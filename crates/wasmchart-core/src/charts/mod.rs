//! Chart kinds and the generic build pipeline.
//!
//! A chart is one [`ChartKind`] impl. [`build`] turns a JSON spec and its data into a
//! [`Built`] chart (scales, layout, scene); nothing in this module refers to a particular chart,
//! so a chart's code reaches the wasm file only through its own export (plan: "Chart trimming").

#[cfg(any(test, feature = "fixtures"))]
pub mod dummy;
pub mod histogram;
pub mod hit;
#[cfg(test)]
mod hit_tests;
pub mod line;
pub(crate) mod line_style;
pub(crate) mod line_validate;
#[cfg(test)]
mod reenter_tests;
#[cfg(test)]
mod tests;

use serde::de::DeserializeOwned;

use crate::data::DataSet;
use crate::error::SpecError;
use crate::guide::{
    GridOptions, axis_marks, axis_ticks, grid_marks, legend_marks, tick_count, title_marks,
};
use crate::layout::{AxisId, Layout, LayoutInput, compute_layout};
use crate::scale::{ContinuousScale, LinearScale, LogScale, ScaleError, TimeScale, TimeZone};
use crate::scene::{Color, Mark, Pt, Rect, Scene, Size};
use crate::spec::{CommonSpec, ScaleKind, ThemeName, Validate, parse_value};
use crate::text::TextMeasure;
use crate::theme::Theme;
use hit::{HitCtx, HitResult};

/// Pipeline stages a built chart can be re-entered at (plan: "Developer API"). `build` runs
/// 2 to 7; [`BuiltChart::reenter`] runs `from` to 7 and keeps the results of the stages before.
/// Stage 3 (ingest) happens in JS and the wasm handle; core treats it like stage 4. Stage 8
/// (render) is not core's.
pub mod stage {
    /// Parse and validate the spec against the data.
    pub const VALIDATE: u8 = 2;
    /// Turn JS data into datasets.
    pub const INGEST: u8 = 3;
    /// Data into the chart's derived form.
    pub const TRANSFORM: u8 = 4;
    /// Domains and scales.
    pub const SCALES: u8 = 5;
    /// Layout and guides.
    pub const LAYOUT: u8 = 6;
    /// The chart's own marks.
    pub const MARKS: u8 = 7;
}

/// One chart type: its spec, what it derives from the data, and how it draws.
///
/// Recipe for each new chart:
/// 1. Define the spec type in `spec/` and implement `Validate` for it.
/// 2. Implement `ChartKind` for the chart: `transform`, `domains`, `axes`, `marks`.
/// 3. Add one export `<type>_build` in `crates/wasmchart-wasm/src/charts.rs` that calls `Handle::build::<K>()`.
/// 4. Add one JS object `defineChart('<type>', (w) => w.<type>_build, { a11yName })`.
/// 5. Add the chart's fixture scene, snapshot and tests.
///
/// Register the chart with `register()`; `defineChart` takes `{ a11yName }` and adds the trimming marker automatically.
pub trait ChartKind {
    /// The user-facing spec, parsed from JSON.
    type Spec: DeserializeOwned + Validate;
    /// What `transform` computes once and `domains`, `axes`, `marks` and `legend` read.
    type Derived;

    /// Whether `transform` reads the axis scales (a log axis splits a line into runs at values
    /// that are not positive). A re-entry at stage 5 then runs `transform` again, without
    /// counting it as a stage 4 run.
    const TRANSFORM_READS_SCALES: bool = false;

    /// The fields every chart spec shares.
    fn common(spec: &Self::Spec) -> &CommonSpec;
    /// Scales, titles and gridlines of the two axes.
    fn axes(spec: &Self::Spec, d: &Self::Derived) -> AxesOptions;
    /// Turns the data into the chart's derived form, with any warnings.
    fn transform(
        spec: &Self::Spec,
        data: &[DataSet],
    ) -> Result<Transformed<Self::Derived>, ChartError>;
    /// The data domains of the two axes.
    fn domains(spec: &Self::Spec, d: &Self::Derived) -> Domains;
    /// The chart's own marks, in draw order, in the plot given by `cx`.
    fn marks(spec: &Self::Spec, d: &Self::Derived, cx: &MarkCtx) -> Vec<Mark>;
    /// The legend, if the chart has one.
    fn legend(_: &Self::Spec, _: &Self::Derived, _: &Theme) -> Option<Legend> {
        None
    }
    /// The data under `p` (CSS px, inside the plot rect), if any (WART-38).
    fn hit(_: &Self::Spec, _: &Self::Derived, _: &HitCtx, _: Pt) -> Option<HitResult> {
        None
    }
}

/// Result of [`ChartKind::transform`].
pub struct Transformed<D> {
    /// The derived data.
    pub derived: D,
    /// Warnings to show the developer (X1).
    pub warnings: Vec<ChartWarning>,
}

/// Data domains of a chart's axes. `None` means the chart has no finite data on that axis.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Domains {
    /// X domain `(min, max)`; milliseconds on a time axis.
    pub x: Option<(f64, f64)>,
    /// Y domain `(min, max)`.
    pub y: Option<(f64, f64)>,
    /// Extend the x domain to tick boundaries.
    pub nice_x: bool,
    /// Extend the y domain to tick boundaries.
    pub nice_y: bool,
}

impl Domains {
    /// Both axes niced.
    pub fn new(x: Option<(f64, f64)>, y: Option<(f64, f64)>) -> Self {
        Domains {
            x,
            y,
            nice_x: true,
            nice_y: true,
        }
    }
}

/// How one axis is drawn.
#[derive(Debug, Clone, PartialEq)]
pub struct AxisOptions {
    /// Scale type.
    pub scale: ScaleKind,
    /// Time axis in UTC instead of local time.
    pub utc: bool,
    /// Axis title.
    pub title: Option<String>,
    /// Gridlines; `None` keeps the default (y only, P5).
    pub grid: Option<bool>,
    /// Text appended to every tick label, e.g. `%`.
    pub tick_suffix: Option<String>,
}

/// Options of both axes.
#[derive(Debug, Clone, PartialEq)]
pub struct AxesOptions {
    /// The x axis.
    pub x: AxisOptions,
    /// The y axis.
    pub y: AxisOptions,
}

/// What `marks` needs to place marks.
pub struct MarkCtx<'a> {
    /// The plot rect in CSS px.
    pub plot: Rect,
    /// The x scale (range is the plot's horizontal extent).
    pub x: &'a dyn ContinuousScale,
    /// The y scale (range runs bottom to top).
    pub y: &'a dyn ContinuousScale,
    /// The chart's theme.
    pub theme: &'a Theme,
}

/// A warning with its code (X1), the spec path it is about and a message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChartWarning {
    /// `Wnnn`, a constant from `warnings.rs`.
    pub code: &'static str,
    /// Where in the spec; may be empty.
    pub path: String,
    /// What happened.
    pub message: String,
}

/// Why a chart could not be built.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ChartError {
    /// The spec or the data it refers to is wrong; the path says where.
    Spec(SpecError),
    /// Something the user cannot fix through the spec.
    Internal(String),
}

impl std::fmt::Display for ChartError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ChartError::Spec(e) => e.fmt(f),
            ChartError::Internal(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for ChartError {}

impl From<SpecError> for ChartError {
    fn from(e: SpecError) -> Self {
        ChartError::Spec(e)
    }
}

/// A chart's legend.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Legend {
    /// One entry per series.
    pub items: Vec<LegendItem>,
}

/// One legend entry.
#[derive(Debug, Clone, PartialEq)]
pub struct LegendItem {
    /// The series' `name`, else its `id`.
    pub label: String,
    /// The series colour.
    pub color: Color,
    /// Whether the series draws point markers.
    pub marker: bool,
}

/// The viewer's local time zone as a function of the UTC instant (ms) to its offset (ms). The
/// browser passes one backed by `Date.getTimezoneOffset`; core cannot reach it (D1).
pub type LocalOffset = fn(f64) -> f64;

#[derive(Clone, Copy)]
enum Zone {
    Utc,
    Local(LocalOffset),
}

impl TimeZone for Zone {
    fn offset_ms(&self, utc_ms: f64) -> f64 {
        match self {
            Zone::Utc => 0.0,
            Zone::Local(f) => f(utc_ms),
        }
    }
}

/// The zone [`build`] uses for time axes that are not UTC: the machine's natively, UTC on
/// wasm32 (the browser build passes its own through [`build_in_zone`]).
#[cfg(not(target_arch = "wasm32"))]
fn default_local() -> LocalOffset {
    |ms| crate::scale::NativeLocal.offset_ms(ms)
}

#[cfg(target_arch = "wasm32")]
fn default_local() -> LocalOffset {
    |_| 0.0
}

/// A built chart, kept by the handle for later re-entry (WART-36, WART-37).
pub struct Built<K: ChartKind> {
    /// The parsed spec.
    pub spec: K::Spec,
    /// The chart's derived data.
    pub derived: K::Derived,
    /// The data the chart was built from.
    pub data: Vec<DataSet>,
    /// The theme named by the spec.
    pub theme: Theme,
    /// The x scale, mapping into the plot.
    pub x: Box<dyn ContinuousScale>,
    /// The y scale, mapping into the plot.
    pub y: Box<dyn ContinuousScale>,
    /// Layout of the last build or relayout.
    pub layout: Layout,
    /// The scene to draw.
    pub scene: Scene,
    /// Warnings from `transform`.
    pub warnings: Vec<ChartWarning>,
    frame: Frame,
}

/// What stays fixed between a build and its relayouts.
struct Frame {
    axes: AxesOptions,
    /// Resolved domains of x and y.
    domains: [[f64; 2]; 2],
    nice: [bool; 2],
    zone: LocalOffset,
}

/// Scales, layout and scene: the result of steps 5 to 7.
struct Stage {
    x: Box<dyn ContinuousScale>,
    y: Box<dyn ContinuousScale>,
    layout: Layout,
    scene: Scene,
}

/// What the handle holds without knowing the chart type.
pub trait BuiltChart {
    /// The scene to draw.
    fn scene(&self) -> &Scene;
    /// Warnings from the build.
    fn warnings(&self) -> &[ChartWarning];
    /// The datasets the chart was built or last re-entered with.
    fn data(&self) -> &[DataSet];
    /// The data under `p` (CSS px); `None` outside the plot rect or when nothing is there.
    fn hit(&self, p: Pt) -> Option<HitResult>;
    /// An x value as a tooltip shows it: like an x tick label, with up to two more decimals.
    fn format_x(&self, v: f64) -> String;
    /// A y value as a tooltip shows it.
    fn format_y(&self, v: f64) -> String;
    /// Lays the chart out again at `size` (CSS px), keeping the derived data. If that fails
    /// the previous scene stays.
    fn relayout(&mut self, size: Size, measure: &dyn TextMeasure);
    /// Re-enters the pipeline at stage `from` (2 to 7, see [`stage`]) with the new `spec` and
    /// `data`. The spec is always validated first (stage 2). Stages before `from` keep their
    /// results: `transform` runs only for `from <= 4` (or 5 when the chart reads its scales
    /// there), scales and layout for `from <= 6`, marks always. On an error nothing changes.
    fn reenter(
        &mut self,
        spec: serde_json::Value,
        data: Vec<DataSet>,
        from: u8,
        size: Size,
        measure: &dyn TextMeasure,
    ) -> Result<Reentered, ChartError>;
}

/// The counted stages a [`BuiltChart::reenter`] ran.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Reentered {
    /// Stage 4 ran.
    pub transform: bool,
    /// Stages 5 and 6 ran.
    pub layout: bool,
    /// Stage 7 ran (always).
    pub marks: bool,
}

/// Builds a chart: parse and validate the spec, transform the data, then scales, layout,
/// guides and marks. Time axes that are not UTC use the machine's zone natively and UTC on
/// wasm32; the browser build calls [`build_in_zone`].
pub fn build<K: ChartKind>(
    spec: serde_json::Value,
    data: Vec<DataSet>,
    size: Size,
    measure: &dyn TextMeasure,
) -> Result<Built<K>, ChartError> {
    build_in_zone(spec, data, size, measure, default_local())
}

/// Like [`build`], with the offset function of the viewer's local zone for time axes (UTC axes
/// ignore it).
pub fn build_in_zone<K: ChartKind>(
    spec: serde_json::Value,
    data: Vec<DataSet>,
    size: Size,
    measure: &dyn TextMeasure,
    local: LocalOffset,
) -> Result<Built<K>, ChartError> {
    let spec: K::Spec = parse_value(spec, &data)?;
    let theme = theme_of::<K>(&spec);
    let Transformed { derived, warnings } = K::transform(&spec, &data)?;
    let frame = frame_of::<K>(&spec, &derived, local);
    let stage = lay_out::<K>(&spec, &derived, &theme, &frame, size, measure)?;
    Ok(Built {
        spec,
        derived,
        data,
        theme,
        x: stage.x,
        y: stage.y,
        layout: stage.layout,
        scene: stage.scene,
        warnings,
        frame,
    })
}

/// The theme the spec names.
fn theme_of<K: ChartKind>(spec: &K::Spec) -> Theme {
    match K::common(spec).theme() {
        ThemeName::Light => Theme::light(),
        ThemeName::Dark => Theme::dark(),
    }
}

/// Domains and axes from the spec and what the chart derived (step 5, before the scales).
fn frame_of<K: ChartKind>(spec: &K::Spec, derived: &K::Derived, zone: LocalOffset) -> Frame {
    let domains = K::domains(spec, derived);
    let axes = K::axes(spec, derived);
    Frame {
        domains: [
            resolve_domain(domains.x, axes.x.scale),
            resolve_domain(domains.y, axes.y.scale),
        ],
        nice: [domains.nice_x, domains.nice_y],
        zone,
        axes,
    }
}

/// `None` becomes `[0, 1]` (`[1, 10]` on a log axis). Charts never return non-finite or
/// reversed domains.
fn resolve_domain(d: Option<(f64, f64)>, scale: ScaleKind) -> [f64; 2] {
    match d {
        Some((lo, hi)) => {
            debug_assert!(
                lo.is_finite() && hi.is_finite() && lo <= hi,
                "chart returned a non-finite or reversed domain: ({lo}, {hi})"
            );
            [lo, hi]
        }
        None if scale == ScaleKind::Log => [1.0, 10.0],
        None => [0.0, 1.0],
    }
}

fn scale_error(axis: &str, e: ScaleError) -> ChartError {
    ChartError::Internal(format!("{axis} axis: {e:?}"))
}

/// A scale over `domain` and `range`, niced to `nice` ticks when given.
fn make_scale(
    opts: &AxisOptions,
    zone: LocalOffset,
    domain: [f64; 2],
    range: [f64; 2],
    nice: Option<usize>,
) -> Result<Box<dyn ContinuousScale>, ScaleError> {
    Ok(match opts.scale {
        ScaleKind::Linear => {
            let s = LinearScale::new(domain, range)?;
            Box::new(nice.map_or_else(|| s.clone(), |n| s.nice(n)))
        }
        ScaleKind::Log => {
            let s = LogScale::new(domain, range)?;
            Box::new(nice.map_or_else(|| s.clone(), |n| s.nice(n)))
        }
        ScaleKind::Time => {
            let zone = if opts.utc {
                Zone::Utc
            } else {
                Zone::Local(zone)
            };
            let s = TimeScale::new(domain, range, zone)?;
            Box::new(nice.map_or_else(|| s.clone(), |n| s.nice(n)))
        }
    })
}

/// Scales and layout (steps 5 and 6).
struct Scaled {
    x: Box<dyn ContinuousScale>,
    y: Box<dyn ContinuousScale>,
    layout: Layout,
}

/// Steps 5 and 6: the layout, then the scales over its plot.
fn scale_and_layout<K: ChartKind>(
    spec: &K::Spec,
    derived: &K::Derived,
    theme: &Theme,
    frame: &Frame,
    size: Size,
    measure: &dyn TextMeasure,
) -> Result<Scaled, ChartError> {
    let guide = theme.guide_style();
    let axes = &frame.axes;
    let spacing = [guide.min_tick_spacing_x, guide.min_tick_spacing_y];
    let nice_count = |i: usize, len: f32| frame.nice[i].then(|| tick_count(len, spacing[i]));

    let legend = K::legend(spec, derived, theme);
    let legend_labels: Vec<String> = legend
        .as_ref()
        .map(|l| l.items.iter().map(|i| i.label.clone()).collect())
        .unwrap_or_default();
    let title = K::common(spec).title.as_deref();
    let input = LayoutInput {
        size,
        title,
        x_title: axes.x.title.as_deref(),
        y_title: axes.y.title.as_deref(),
        legend: (!legend_labels.is_empty()).then_some(legend_labels.as_slice()),
        x_tick_suffix: axes.x.tick_suffix.as_deref(),
        y_tick_suffix: axes.y.tick_suffix.as_deref(),
    };
    let layout = compute_layout(&input, &theme.layout_style(), measure, &mut |axis, len| {
        let (i, opts) = match axis {
            AxisId::X => (0, &axes.x),
            AxisId::Y => (1, &axes.y),
        };
        make_scale(
            opts,
            frame.zone,
            frame.domains[i],
            [0.0, f64::from(len)],
            nice_count(i, len),
        )
        .map(|s| {
            s.ticks(tick_count(len, spacing[i]))
                .into_iter()
                .map(|t| t.label)
                .collect()
        })
        .unwrap_or_default()
    });

    let plot = layout.plot;
    let (px, py) = (f64::from(plot.x), f64::from(plot.y));
    let (pr, pb) = (px + f64::from(plot.w), py + f64::from(plot.h));
    let x = make_scale(
        &axes.x,
        frame.zone,
        frame.domains[0],
        [px, pr],
        nice_count(0, plot.w),
    )
    .map_err(|e| scale_error("x", e))?;
    let y = make_scale(
        &axes.y,
        frame.zone,
        frame.domains[1],
        [pb, py],
        nice_count(1, plot.h),
    )
    .map_err(|e| scale_error("y", e))?;
    Ok(Scaled { x, y, layout })
}

/// Step 7 and the guides: grid, axes, legend, the chart's marks and titles, on `scaled`.
fn compose<K: ChartKind>(
    spec: &K::Spec,
    derived: &K::Derived,
    theme: &Theme,
    frame: &Frame,
    size: Size,
    measure: &dyn TextMeasure,
    scaled: (&Layout, &dyn ContinuousScale, &dyn ContinuousScale),
) -> Scene {
    let (layout, x, y) = scaled;
    let guide = theme.guide_style();
    let axes = &frame.axes;
    let legend = K::legend(spec, derived, theme);
    let title = K::common(spec).title.as_deref();
    let plot = layout.plot;
    let x_ticks = axis_ticks(
        AxisId::X,
        layout,
        x,
        &guide,
        measure,
        axes.x.tick_suffix.as_deref(),
    );
    let y_ticks = axis_ticks(
        AxisId::Y,
        layout,
        y,
        &guide,
        measure,
        axes.y.tick_suffix.as_deref(),
    );
    let x_marks = axis_marks(
        AxisId::X,
        layout,
        x,
        &x_ticks,
        axes.x.title.as_deref(),
        &guide,
    );
    let y_marks = axis_marks(
        AxisId::Y,
        layout,
        y,
        &y_ticks,
        axes.y.title.as_deref(),
        &guide,
    );
    let default_grid = GridOptions::default();
    let grid = GridOptions {
        x: axes.x.grid.unwrap_or(default_grid.x),
        y: axes.y.grid.unwrap_or(default_grid.y),
    };

    let mut scene = Scene::new(size, theme.background);
    scene
        .marks
        .extend(grid_marks(layout, x, y, &x_ticks, &y_ticks, grid, &guide));
    let cx = MarkCtx { plot, x, y, theme };
    if let Some(legend) = &legend {
        scene.marks.extend(legend_marks(legend, layout, theme));
    }
    scene.marks.extend(K::marks(spec, derived, &cx));
    scene.marks.extend(x_marks.lines);
    scene.marks.extend(y_marks.lines);
    scene.marks.extend(x_marks.text);
    scene.marks.extend(y_marks.text);
    scene.marks.extend(title_marks(layout, title, &guide));
    scene
}

/// Steps 5 to 7: scales, layout, guides and marks.
fn lay_out<K: ChartKind>(
    spec: &K::Spec,
    derived: &K::Derived,
    theme: &Theme,
    frame: &Frame,
    size: Size,
    measure: &dyn TextMeasure,
) -> Result<Stage, ChartError> {
    let Scaled { x, y, layout } =
        scale_and_layout::<K>(spec, derived, theme, frame, size, measure)?;
    let scene = compose::<K>(
        spec,
        derived,
        theme,
        frame,
        size,
        measure,
        (&layout, x.as_ref(), y.as_ref()),
    );
    Ok(Stage {
        x,
        y,
        layout,
        scene,
    })
}

impl<K: ChartKind> BuiltChart for Built<K> {
    fn scene(&self) -> &Scene {
        &self.scene
    }

    fn warnings(&self) -> &[ChartWarning] {
        &self.warnings
    }

    fn data(&self) -> &[DataSet] {
        &self.data
    }

    fn hit(&self, p: Pt) -> Option<HitResult> {
        let plot = self.layout.plot;
        let (x, y) = (f64::from(p.x), f64::from(p.y));
        let inside = x >= f64::from(plot.x)
            && x <= f64::from(plot.x) + f64::from(plot.w)
            && y >= f64::from(plot.y)
            && y <= f64::from(plot.y) + f64::from(plot.h);
        if !inside || plot.w <= 0.0 || plot.h <= 0.0 {
            return None;
        }
        let cx = HitCtx {
            plot,
            x: self.x.as_ref(),
            y: self.y.as_ref(),
            theme: &self.theme,
        };
        K::hit(&self.spec, &self.derived, &cx, p)
    }

    fn format_x(&self, v: f64) -> String {
        let n = tick_count(
            self.layout.plot.w,
            self.theme.guide_style().min_tick_spacing_x,
        );
        let suffix = self.frame.axes.x.tick_suffix.as_deref().unwrap_or_default();
        format!("{}{suffix}", self.x.format_value(v, n))
    }

    fn format_y(&self, v: f64) -> String {
        let n = tick_count(
            self.layout.plot.h,
            self.theme.guide_style().min_tick_spacing_y,
        );
        let suffix = self.frame.axes.y.tick_suffix.as_deref().unwrap_or_default();
        format!("{}{suffix}", self.y.format_value(v, n))
    }

    fn relayout(&mut self, size: Size, measure: &dyn TextMeasure) {
        if let Ok(stage) = lay_out::<K>(
            &self.spec,
            &self.derived,
            &self.theme,
            &self.frame,
            size,
            measure,
        ) {
            self.x = stage.x;
            self.y = stage.y;
            self.layout = stage.layout;
            self.scene = stage.scene;
        }
    }

    fn reenter(
        &mut self,
        spec: serde_json::Value,
        data: Vec<DataSet>,
        from: u8,
        size: Size,
        measure: &dyn TextMeasure,
    ) -> Result<Reentered, ChartError> {
        // Stage 2, whatever `from` is.
        let spec: K::Spec = parse_value(spec, &data)?;
        let theme = theme_of::<K>(&spec);
        let ran_transform = from <= stage::TRANSFORM;
        let fresh = if ran_transform || (from == stage::SCALES && K::TRANSFORM_READS_SCALES) {
            Some(K::transform(&spec, &data)?)
        } else {
            None
        };
        let derived = fresh.as_ref().map_or(&self.derived, |t| &t.derived);
        let frame = frame_of::<K>(&spec, derived, self.frame.zone);
        let (layout_ran, scaled) = if from <= stage::LAYOUT {
            let s = scale_and_layout::<K>(&spec, derived, &theme, &frame, size, measure)?;
            (true, Some(s))
        } else {
            (false, None)
        };
        let (layout, x, y) = match &scaled {
            Some(s) => (&s.layout, s.x.as_ref(), s.y.as_ref()),
            None => (&self.layout, self.x.as_ref(), self.y.as_ref()),
        };
        let scene = compose::<K>(
            &spec,
            derived,
            &theme,
            &frame,
            size,
            measure,
            (layout, x, y),
        );

        // Nothing failed: commit.
        if let Some(t) = fresh {
            self.derived = t.derived;
            self.warnings = t.warnings;
        }
        if let Some(s) = scaled {
            self.x = s.x;
            self.y = s.y;
            self.layout = s.layout;
        }
        self.spec = spec;
        self.theme = theme;
        self.data = data;
        self.frame = frame;
        self.scene = scene;
        Ok(Reentered {
            transform: ran_transform,
            layout: layout_ran,
            marks: true,
        })
    }
}
