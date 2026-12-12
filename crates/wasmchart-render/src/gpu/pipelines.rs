//! Render pipelines: one per instance kind, sharing one uniform bind group layout.

use wgpu::{
    BlendComponent, BlendFactor, BlendOperation, BlendState, ColorTargetState, ColorWrites,
    MultisampleState, PrimitiveState, PrimitiveTopology, VertexAttribute, VertexBufferLayout,
    VertexFormat, VertexStepMode,
};

use super::batch::{Kind, POINT_STRIDE, RECT_STRIDE, SEGMENT_STRIDE};

/// Bytes of the uniform block `{ viewport_css: vec2<f32>, dpr: f32, linearize: f32 }`.
pub const UNIFORM_SIZE: u64 = 16;

/// The three pipelines and the bind group layout of the uniforms they share.
pub struct Pipelines {
    /// Group 0: the uniform block.
    pub globals_layout: wgpu::BindGroupLayout,
    pipelines: [wgpu::RenderPipeline; 3],
}

impl Pipelines {
    /// Pipelines for a colour target of `format` with `sample_count` samples.
    pub fn new(device: &wgpu::Device, format: wgpu::TextureFormat, sample_count: u32) -> Pipelines {
        let globals_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("wasmchart globals"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: wgpu::BufferSize::new(UNIFORM_SIZE),
                },
                count: None,
            }],
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("wasmchart pipeline layout"),
            bind_group_layouts: &[Some(&globals_layout)],
            immediate_size: 0,
        });

        // Instance layouts. Colours are `Unorm8x4`: bytes r, g, b, a read as 0..1.
        let rect_attrs = [
            VertexAttribute {
                format: VertexFormat::Float32x4,
                offset: 0,
                shader_location: 0,
            },
            VertexAttribute {
                format: VertexFormat::Unorm8x4,
                offset: 16,
                shader_location: 1,
            },
        ];
        let segment_attrs = [
            VertexAttribute {
                format: VertexFormat::Float32x4,
                offset: 0,
                shader_location: 0,
            },
            VertexAttribute {
                format: VertexFormat::Float32,
                offset: 16,
                shader_location: 1,
            },
            VertexAttribute {
                format: VertexFormat::Unorm8x4,
                offset: 20,
                shader_location: 2,
            },
        ];
        let point_attrs = [
            VertexAttribute {
                format: VertexFormat::Float32x4,
                offset: 0,
                shader_location: 0,
            },
            VertexAttribute {
                format: VertexFormat::Unorm8x4,
                offset: 16,
                shader_location: 1,
            },
            VertexAttribute {
                format: VertexFormat::Unorm8x4,
                offset: 20,
                shader_location: 2,
            },
        ];

        let make = |label: &str, source: &str, stride: usize, attrs: &[VertexAttribute]| {
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(label),
                source: wgpu::ShaderSource::Wgsl(source.into()),
            });
            let buffers = [Some(VertexBufferLayout {
                array_stride: stride as u64,
                step_mode: VertexStepMode::Instance,
                attributes: attrs,
            })];
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(&layout),
                vertex: wgpu::VertexState {
                    module: &module,
                    entry_point: Some("vs_main"),
                    compilation_options: Default::default(),
                    buffers: &buffers,
                },
                primitive: PrimitiveState {
                    topology: PrimitiveTopology::TriangleStrip,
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
            pipelines: [
                make(
                    "wasmchart rect",
                    include_str!("../../shaders/rect.wgsl"),
                    RECT_STRIDE,
                    &rect_attrs,
                ),
                make(
                    "wasmchart segment",
                    include_str!("../../shaders/segment.wgsl"),
                    SEGMENT_STRIDE,
                    &segment_attrs,
                ),
                make(
                    "wasmchart point",
                    include_str!("../../shaders/point.wgsl"),
                    POINT_STRIDE,
                    &point_attrs,
                ),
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
