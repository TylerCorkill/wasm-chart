//! Renders every conformance case (`packages/conformance/cases/**/<name>.json`) to an SVG
//! snapshot, shapes only, as `tests/snapshots/conformance__<name>.snap(.svg)` (WART-27). The
//! browser specs in `packages/conformance` compare each renderer with these files.
#![cfg(feature = "testing")]

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use wasmchart_core::scene::Scene;
use wasmchart_render::{SvgOptions, assert_svg_snapshot};

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn case_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let mut entries: Vec<_> = std::fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", dir.display()))
        .map(|e| e.unwrap().path())
        .collect();
    entries.sort();
    for p in entries {
        if p.is_dir() {
            case_files(&p, out);
        } else if p.extension().is_some_and(|e| e == "json") {
            out.push(p);
        }
    }
}

#[test]
fn conformance_cases() {
    let root = repo_root();
    let mut files = Vec::new();
    case_files(&root.join("packages/conformance/cases"), &mut files);
    assert!(!files.is_empty(), "no conformance cases found");

    let mut seen = HashSet::new();
    for file in files {
        let text = std::fs::read_to_string(&file).unwrap();
        let case: serde_json::Value = serde_json::from_str(&text)
            .unwrap_or_else(|e| panic!("{}: invalid JSON: {e}", file.display()));
        let name = case["name"]
            .as_str()
            .unwrap_or_else(|| panic!("{}: missing \"name\"", file.display()))
            .to_string();
        assert!(
            seen.insert(name.clone()),
            "case \"{name}\": duplicate name across cases/**"
        );
        assert!(
            case.get("spec").is_none(),
            "case \"{name}\": \"spec\" cases are not supported yet"
        );
        let scene_json = match &case["scene"] {
            serde_json::Value::String(path) => std::fs::read_to_string(root.join(path))
                .unwrap_or_else(|e| panic!("case \"{name}\": cannot read scene {path}: {e}")),
            v @ serde_json::Value::Object(_) => v.to_string(),
            _ => panic!("case \"{name}\": \"scene\" must be a path or an inline scene object"),
        };
        let scene = Scene::from_json(&scene_json)
            .unwrap_or_else(|e| panic!("case \"{name}\": invalid scene: {e}"));
        let (w, h) = (case["width"].as_f64(), case["height"].as_f64());
        assert!(
            w == Some(f64::from(scene.size.w)) && h == Some(f64::from(scene.size.h)),
            "case \"{name}\": width/height {w:?}x{h:?} must equal the scene size {}x{}",
            scene.size.w,
            scene.size.h
        );
        assert_svg_snapshot!(
            format!("conformance__{name}"),
            &scene,
            &SvgOptions { text: false }
        );
    }
}
