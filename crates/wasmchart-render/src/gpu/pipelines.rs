//! Render pipelines: one per instance kind, sharing one uniform bind group layout. The segment
//! and join pipelines also read a dash table (group 1).

use wgpu::{
    BlendComponent, BlendFactor, BlendOperation, BlendState, ColorTargetState, ColorWrites,
    MultisampleState, PrimitiveState, PrimitiveTopology, VertexAttribute, VertexBufferLayout,
    VertexFormat, VertexStepMode,
};

use super::batch::{JOIN_STRIDE, Kind, POINT_STRIDE, RECT_STRIDE, SEGMENT_STRIDE};
use super::stroke::DASH_TABLE_BYTES;

/// Bytes of the uniform block `{ viewport_css: vec2<f32>, dpr: f32, linearize: f32 }`.
pub const UNIFORM_SIZE: u64 = 16;

/// The four pipelines and the bind group layouts of the uniforms they share.
pub struct Pipelines {
    /// Group 0: the uniform block.
    pub globals_layout: wgpu::BindGroupLayout,
    /// Group 1 of the segment and join pipelines: one dash table (64 patterns).
    pub dash_layout: wgpu::BindGroupLayout,
    pipelines: [wgpu::RenderPipeline; 4],
}

const fn attr(format: VertexFormat, offset: u64, shader_location: u32) -> VertexAttribute {
    VertexAttribute {
        format,
        offset,
        shader_location,
    }
}

fn uniform_layout(
    device: &wgpu::Device,
    label: &str,
    size: u64,
    visibility: wgpu::ShaderStages,
) -> wgpu::BindGroupLayout {
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some(label),
        entries: &[wgpu::BindGroupLayoutEntry {
            binding: 0,
            visibility,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Uniform,
                has_dynamic_offset: false,
                min_binding_size: wgpu::BufferSize::new(size),
            },
            count: None,
        }],
    })
}

impl Pipelines {
    /// Pipelines for a colour target of `format` with `sample_count` samples.
    pub fn new(device: &wgpu::Device, format: wgpu::TextureFormat, sample_count: u32) -> Pipelines {
        let stages = wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT;
        let globals_layout = uniform_layout(device, "wasmchart globals", UNIFORM_SIZE, stages);
        let dash_layout =
            uniform_layout(device, "wasmchart dashes", DASH_TABLE_BYTES as u64, stages);
        let plain_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("wasmchart pipeline layout"),
            bind_group_layouts: &[Some(&globals_layout)],
            immediate_size: 0,
        });
        let stroke_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("wasmchart stroke pipeline layout"),
            bind_group_layouts: &[Some(&globals_layout), Some(&dash_layout)],
            immediate_size: 0,
        });

        // Instance layouts. Colours are `Unorm8x4`: bytes r, g, b, a read as 0..1.
        let rect_attrs = [
            attr(VertexFormat::Float32x4, 0, 0),
            attr(VertexFormat::Unorm8x4, 16, 1),
        ];
        let segment_attrs = [
            attr(VertexFormat::Float32x4, 0, 0),
            attr(VertexFormat::Float32, 16, 1),
            attr(VertexFormat::Unorm8x4, 20, 2),
            attr(VertexFormat::Float32, 24, 3),
            attr(VertexFormat::Uint32, 28, 4),
            attr(VertexFormat::Uint32, 32, 5),
        ];
        let point_attrs = [
            attr(VertexFormat::Float32x4, 0, 0),
            attr(VertexFormat::Unorm8x4, 16, 1),
            attr(VertexFormat::Unorm8x4, 20, 2),
        ];
        let join_attrs = [
            attr(VertexFormat::Float32x4, 0, 0),
            attr(VertexFormat::Float32x4, 16, 1),
            attr(VertexFormat::Unorm8x4, 32, 2),
            attr(VertexFormat::Uint32, 36, 3),
            attr(VertexFormat::Uint32, 40, 4),
        ];

        struct Spec<'a> {
            label: &'a str,
            source: String,
            layout: &'a wgpu::PipelineLayout,
            stride: usize,
            attrs: &'a [VertexAttribute],
            topology: PrimitiveTopology,
        }
        let common = include_str!("../../shaders/common.wgsl");
        let make = |spec: Spec| {
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(spec.label),
                source: wgpu::ShaderSource::Wgsl(spec.source.into()),
            });
            let buffers = [Some(VertexBufferLayout {
                array_stride: spec.stride as u64,
                step_mode: VertexStepMode::Instance,
                attributes: spec.attrs,
            })];
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(spec.label),
                layout: Some(spec.layout),
                vertex: wgpu::VertexState {
                    module: &module,
                    entry_point: Some("vs_main"),
                    compilation_options: Default::default(),
                    buffers: &buffers,
                },
                primitive: PrimitiveState {
                    topology: spec.topology,
                    ..Default::default()
                },
                depth_stencil: None,
                multisample: MultisampleState {
                    count: sample_count,
                    mask: !0,
                    alpha_to_coverage_enabled: false,
                },
                fragment: Some(wgpu::FragmentState {
                    module: &module,
                    entry_point: Some("fs_main"),
                    compilation_options: Default::default(),
                    targets: &[Some(ColorTargetState {
                        format,
                        // The shaders output premultiplied colour.
                        blend: Some(BlendState {
                            color: PREMULTIPLIED,
                            alpha: PREMULTIPLIED,
                        }),
                        write_mask: ColorWrites::ALL,
                    })],
                }),
                multiview_mask: None,
                cache: None,
            })
        };

        Pipelines {
            globals_layout,
            dash_layout,
            pipelines: [
                make(Spec {
                    label: "wasmchart rect",
                    source: include_str!("../../shaders/rect.wgsl").to_owned(),
                    layout: &plain_layout,
                    stride: RECT_STRIDE,
                    attrs: &rect_attrs,
                    topology: PrimitiveTopology::TriangleStrip,
                }),
                make(Spec {
                    label: "wasmchart segment",
                    source: format!("{common}\n{}", include_str!("../../shaders/segment.wgsl")),
                    layout: &stroke_layout,
                    stride: SEGMENT_STRIDE,
                    attrs: &segment_attrs,
                    topology: PrimitiveTopology::TriangleStrip,
                }),
                make(Spec {
                    label: "wasmchart point",
                    source: include_str!("../../shaders/point.wgsl").to_owned(),
                    layout: &plain_layout,
                    stride: POINT_STRIDE,
                    attrs: &point_attrs,
                    topology: PrimitiveTopology::TriangleStrip,
                }),
                make(Spec {
                    label: "wasmchart join",
                    source: format!("{common}\n{}", include_str!("../../shaders/join.wgsl")),
                    layout: &stroke_layout,
                    stride: JOIN_STRIDE,
                    attrs: &join_attrs,
                    topology: PrimitiveTopology::TriangleList,
                }),
            ],
        }
    }

    /// The pipeline for `kind`.
    pub fn get(&self, kind: Kind) -> &wgpu::RenderPipeline {
        &self.pipelines[kind.index()]
    }
}

const PREMULTIPLIED: BlendComponent = BlendComponent {
    src_factor: BlendFactor::One,
    dst_factor: BlendFactor::OneMinusSrcAlpha,
    operation: BlendOperation::Add,
};
