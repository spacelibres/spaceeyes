use crate::{AssetDescriptor, AssetKind, Core, SessionPermissions, SharedCore};
use wasm_bindgen::prelude::*;

/// Host-only bridge. Plugins receive the TS SDK, never this binding.
#[wasm_bindgen]
#[derive(Default)]
pub struct WasmCore {
    #[cfg(feature = "browser-render")]
    frame_budget: crate::frame_budget::SharedFrameBudget,
    #[cfg(feature = "browser-render")]
    render_timings: crate::render_timings::RenderTimings,
    core: SharedCore,
    picks: crate::picking::SharedPickFrame,
    #[cfg(feature = "browser-render")]
    renderer_stop: Option<std::sync::Arc<std::sync::atomic::AtomicBool>>,
}

impl WasmCore {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Core>, String> {
        self.core.lock().map_err(|_| "CoreUnavailable".to_owned())
    }
}

impl Drop for WasmCore {
    fn drop(&mut self) {
        #[cfg(feature = "browser-render")]
        if let Some(stop) = &self.renderer_stop {
            stop.store(true, std::sync::atomic::Ordering::Release);
        }
    }
}

#[wasm_bindgen]
impl WasmCore {
    #[cfg(feature = "browser-render")]
    pub fn renderer_mhd(&self, body: &str, data: &[u8]) -> Result<(), String> {
        let mut core = self.lock()?;
        core.mhd = if body.is_empty() {
            None
        } else {
            Some(crate::mhd::Replay::parse(body, data, core.clock().epoch())?)
        };
        Ok(())
    }
    #[cfg(feature = "browser-render")]
    pub fn renderer_enlil(&self, data: &[u8], enabled: bool) -> Result<String, String> {
        let mut core = self.lock()?;
        if !enabled {
            core.enlil = None;
        } else if !data.is_empty() {
            core.enlil = Some(crate::enlil::Field::parse(data)?);
        }
        Ok(core
            .enlil
            .as_ref()
            .map_or_else(String::new, |field| field.status(core.clock().epoch())))
    }
    #[cfg(feature = "browser-render")]
    pub fn renderer_igrf(
        &self,
        cof: &str,
        lines: bool,
        proton: bool,
        energy: f64,
        pitch: f64,
    ) -> Result<(), String> {
        let mut core = self.lock()?;
        if !lines && !proton {
            core.geomagnetic = None;
            return Ok(());
        }
        if core.geomagnetic.is_none() {
            core.geomagnetic = Some(crate::geomagnetic::Layer::new(cof)?);
        }
        if let Some(layer) = &mut core.geomagnetic {
            layer.configure(lines, proton, energy, pitch)?;
        }
        Ok(())
    }

    #[cfg(feature = "browser-render")]
    pub fn renderer_magnetosphere(&self, json: &str, now: f64) -> Result<String, String> {
        let mut core = self.lock()?;
        if json != "status" {
            let mut next = crate::magnetosphere::Layer::parse(json, now);
            if let (Some(layer), Some(old)) = (&mut next, &core.magnetosphere) {
                layer.resume(old);
            }
            core.magnetosphere = next;
        }
        Ok(core
            .magnetosphere
            .as_ref()
            .map_or_else(String::new, |layer| layer.status(core.clock().epoch())))
    }

    #[cfg(feature = "browser-render")]
    pub fn renderer_solar_wind(
        &self,
        unix: f64,
        speed: f32,
        density: f32,
        now: f64,
    ) -> Result<(), String> {
        if let Some(sample) = crate::solar_wind::Sample::new(unix, speed, density, now) {
            self.lock()?.solar_wind = Some(sample);
        }
        Ok(())
    }

    pub fn set_model_joints(
        &self,
        session: &str,
        plugin: &str,
        id: &str,
        json: &str,
    ) -> Result<(), String> {
        let aims = serde_json::from_str(json).map_err(|_| "InvalidVisual".to_owned())?;
        self.lock()?
            .set_model_joints(session, plugin, id, aims)
            .map_err(|e| format!("{e:?}"))
    }
    pub fn model_joint_status(
        &self,
        session: &str,
        plugin: &str,
        id: &str,
    ) -> Result<String, String> {
        let core = self.lock()?;
        if !core
            .authorize(session, plugin)
            .map_err(|e| format!("{e:?}"))?
            .visual_control
        {
            return Err("PermissionDenied".into());
        }
        if core.objects.get(id).ok_or("UnknownObject")? != session {
            return Err("WrongOwner".into());
        }
        Ok(core.model_joint_status(id).to_string())
    }
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    #[cfg(feature = "browser-render")]
    pub fn renderer_cursor(&self, u: f32, v: f32) -> Result<(), String> {
        self.lock()?.canvas_cursor =
            ((0.0..=1.0).contains(&u) && (0.0..=1.0).contains(&v)).then_some([u, v]);
        Ok(())
    }
    #[cfg(feature = "browser-render")]
    pub fn renderer_observer(
        &self,
        mode: &str,
        latitude: f32,
        longitude: f32,
    ) -> Result<(), String> {
        let mut core = self.lock()?;
        core.observer = if mode == "orbit" {
            None
        } else {
            Some(crate::observatory::Observer::new(
                &core, mode, latitude, longitude,
            )?)
        };
        Ok(())
    }
    #[cfg(feature = "browser-render")]
    pub fn renderer_track(&self, x: f32, y: f32, z: f32) -> Result<(), String> {
        if let Some(observer) = self.lock()?.observer.as_mut() {
            observer.track = bevy::prelude::Vec3::new(x, z, -y).normalize_or_zero();
        }
        Ok(())
    }
    #[cfg(feature = "browser-render")]
    pub fn renderer_tile_view(&self) -> Result<String, String> {
        Ok(self.lock()?.tiles.view.clone())
    }
    #[cfg(feature = "browser-render")]
    pub fn renderer_tiles(&self, body: &str, json: &str, rgba: Vec<u8>) -> Result<(), String> {
        self.lock()?.tiles.set(body, json, rgba)
    }
    #[cfg(feature = "browser-render")]
    pub fn renderer_sky_guide(&self, json: &str) -> Result<(), String> {
        let data = crate::sky_guide::Catalog::parse(json)?;
        self.lock()?.guide.catalog = Some(data);
        Ok(())
    }
    #[cfg(feature = "browser-render")]
    pub fn renderer_constellations(&self, enabled: bool, language: &str) -> Result<(), String> {
        let mut core = self.lock()?;
        core.guide.hidden = !enabled;
        core.guide.language = language.to_owned();
        Ok(())
    }
    #[cfg(feature = "browser-render")]
    pub fn renderer_cinema(&self, enabled: bool) -> Result<(), String> {
        self.lock()?.cinema = enabled;
        Ok(())
    }
    #[cfg(feature = "browser-render")]
    pub fn renderer_sky_colors(&self, deep: u32, primary: u32) -> Result<(), String> {
        self.lock()?.sky_colors = Some([deep, primary]);
        Ok(())
    }
    #[cfg(feature = "browser-render")]
    pub fn renderer_work_pending(&self, pending: u32) -> Result<(), String> {
        self.frame_budget
            .lock()
            .map_err(|_| "RendererUnavailable".to_owned())?
            .set_noncritical_pending(pending);
        Ok(())
    }
    #[cfg(feature = "browser-render")]
    pub fn renderer_visible(&self, visible: bool) -> Result<(), String> {
        self.frame_budget
            .lock()
            .map_err(|_| "RendererUnavailable".to_owned())?
            .set_visible(visible);
        Ok(())
    }
    #[cfg(feature = "browser-render")]
    pub fn performance_snapshot(&self) -> Result<String, String> {
        let budget = self
            .frame_budget
            .lock()
            .map_err(|_| "RendererUnavailable".to_owned())?;
        let mut snapshot = serde_json::to_value(budget.snapshot())
            .map_err(|_| "RendererUnavailable".to_owned())?;
        snapshot["stagesMs"] = serde_json::to_value(self.render_timings.snapshot())
            .map_err(|_| "RendererUnavailable".to_owned())?;
        snapshot["startup"] = serde_json::to_value(self.render_timings.startup_snapshot())
            .map_err(|_| "RendererUnavailable".to_owned())?;
        Ok(snapshot.to_string())
    }
    #[cfg(feature = "browser-render")]
    pub fn start_renderer(&mut self, canvas: &str) -> Result<(), String> {
        if self.renderer_stop.is_some() {
            return Err("RendererAlreadyStarted".into());
        }
        if canvas.is_empty() || canvas.len() > 256 {
            return Err("InvalidCanvas".into());
        }
        let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        self.renderer_stop = Some(stop.clone());
        crate::renderer::create_browser_app(
            self.core.clone(),
            stop,
            canvas,
            self.picks.clone(),
            self.frame_budget.clone(),
            self.render_timings.clone(),
        )
        .run();
        Ok(())
    }

    #[cfg(feature = "browser-render")]
    pub fn stop_renderer(&self) {
        if let Some(stop) = &self.renderer_stop {
            stop.store(true, std::sync::atomic::Ordering::Release);
        }
        if let Ok(mut frame) = self.picks.lock() {
            *frame = Default::default();
        }
    }

    /// Host input only: normalized canvas coordinates, not a plugin capability.
    pub fn pick_object(&self, u: f64, v: f64) -> Result<Option<String>, String> {
        if !u.is_finite()
            || !v.is_finite()
            || !(0.0..=1.0).contains(&u)
            || !(0.0..=1.0).contains(&v)
        {
            return Err("InvalidViewportPoint".into());
        }
        #[cfg(feature = "browser-render")]
        if self
            .renderer_stop
            .as_ref()
            .is_none_or(|stop| stop.load(std::sync::atomic::Ordering::Acquire))
        {
            return Ok(None);
        }
        let candidate = self
            .picks
            .lock()
            .map_err(|_| "RendererUnavailable".to_owned())?
            .pick(u as f32, v as f32)
            .map(str::to_owned);
        let Some(id) = candidate else {
            return Ok(None);
        };
        let core = self.lock()?;
        if core.object_state_at(&id, core.clock().epoch()).is_err()
            || core
                .visual_status(&id)
                .ok()
                .flatten()
                .is_some_and(|status| {
                    matches!(
                        status.phase,
                        crate::VisualPhase::Failed | crate::VisualPhase::Suspended
                    )
                })
        {
            return Ok(None);
        }
        Ok(Some(id))
    }

    pub fn open_session(
        &mut self,
        id: &str,
        plugin: &str,
        camera: bool,
        data: bool,
        time: bool,
        visual: bool,
    ) -> Result<(), String> {
        self.lock()?
            .open_session_with_permissions(
                id,
                plugin,
                SessionPermissions {
                    camera_control: camera,
                    data_publish: data,
                    time_control: time,
                    visual_control: visual,
                },
            )
            .map_err(|e| format!("{e:?}"))
    }

    pub fn tdb_to_utc(&self, tdb_seconds: f64) -> Result<f64, String> {
        if !tdb_seconds.is_finite() || tdb_seconds.abs() > 1e12 {
            return Err("InvalidTime".into());
        }
        crate::time_conversion::tdb_to_utc_unix(tdb_seconds).map_err(|e| format!("{e:?}"))
    }
    pub fn utc_to_tdb(&self, unix_seconds: f64) -> Result<f64, String> {
        if !unix_seconds.is_finite() || unix_seconds.abs() > 1e12 {
            return Err("InvalidTime".into());
        }
        Ok(hifitime::Epoch::from_unix_seconds(unix_seconds).to_tdb_seconds())
    }
    pub fn trajectory(
        &mut self,
        session: &str,
        plugin: &str,
        target: &str,
        points_json: &str,
    ) -> Result<(), String> {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        struct Timed {
            draw_range_tdb_seconds: Option<[f64; 2]>,
            draw_epoch_tdb_seconds: Option<f64>,
            #[serde(default)]
            draw_relative_start: bool,
            #[serde(default)]
            draw_relative_end: bool,
            conic: Option<crate::ConicOrbit>,
            points: Vec<[f64; 3]>,
            epochs: Vec<f64>,
            origin_id: Option<String>,
            #[serde(default)]
            reference_orientation: bool,
            visible_interval: Option<String>,
            color_rgba: Option<[f32; 4]>,
            kind: Option<String>,
            trail_duration_seconds: Option<f64>,
            #[serde(default)]
            break_indices: Vec<usize>,
        }
        #[derive(serde::Deserialize)]
        #[serde(untagged)]
        enum Payload {
            Static(Vec<[f64; 3]>),
            Timed(Box<Timed>),
        }
        if points_json.len() > 1024 * 1024 {
            return Err("InvalidVisual".into());
        }
        // Timed objects are the high-volume SDK path. Deserialize them directly
        // instead of buffering every point in Serde's untagged Content tree.
        // Preserve the historical untagged parser for all non-object inputs,
        // including positional Timed arrays accepted by that parser.
        let payload = if points_json
            .bytes()
            .find(|b| !matches!(b, b' ' | b'\t' | b'\n' | b'\r'))
            == Some(b'{')
        {
            serde_json::from_str::<Box<Timed>>(points_json).map(Payload::Timed)
        } else {
            serde_json::from_str::<Payload>(points_json)
        }
        .map_err(|_| "InvalidVisual".to_owned())?;
        let mut core = self.lock()?;
        match payload {
            Payload::Static(points) => {
                core.set_annotation(session, plugin, target, Some(points), None)
            }
            Payload::Timed(timed) => {
                let Timed {
                    draw_range_tdb_seconds,
                    draw_epoch_tdb_seconds,
                    draw_relative_start,
                    draw_relative_end,
                    conic,
                    points,
                    epochs,
                    origin_id,
                    reference_orientation,
                    visible_interval,
                    color_rgba,
                    kind,
                    trail_duration_seconds,
                    break_indices,
                } = *timed;
                core.set_trajectory_with_style(
                    session,
                    plugin,
                    target,
                    points,
                    epochs,
                    crate::TrajectoryStyle {
                        draw_range_tdb_seconds,
                        draw_epoch_tdb_seconds,
                        draw_relative_start,
                        draw_relative_end,
                        conic,
                        origin_id,
                        reference_orientation,
                        visible_interval,
                        color_rgba,
                        kind,
                        trail_duration_seconds,
                        break_indices,
                    },
                )
            }
        }
        .map_err(|e| format!("{e:?}"))
    }
    pub fn label(
        &mut self,
        session: &str,
        plugin: &str,
        target: &str,
        text: &str,
    ) -> Result<(), String> {
        self.lock()?
            .set_annotation(session, plugin, target, None, Some(text.to_owned()))
            .map_err(|e| format!("{e:?}"))
    }
    pub fn layers(
        &mut self,
        session: &str,
        plugin: &str,
        labels: bool,
        trajectories: bool,
    ) -> Result<(), String> {
        self.lock()?
            .set_layers(session, plugin, labels, trajectories)
            .map_err(|e| format!("{e:?}"))
    }
    pub fn camera_fov(&mut self, session: &str, plugin: &str, degrees: f32) -> Result<(), String> {
        self.lock()?
            .set_camera_fov(session, plugin, degrees)
            .map_err(|e| format!("{e:?}"))
    }
    pub fn camera_fov_degrees(&self) -> Result<f32, String> {
        Ok(self.lock()?.camera_fov_degrees())
    }
    pub fn camera_observe(
        &mut self,
        session: &str,
        plugin: &str,
        json: &str,
    ) -> Result<(), String> {
        if json.len() > 65536 {
            return Err("InvalidState".into());
        }
        let v: crate::CameraObservation =
            serde_json::from_str(json).map_err(|_| "InvalidState".to_string())?;
        self.lock()?
            .set_camera_observation_with_context(session, plugin, v)
            .map_err(|e| format!("{e:?}"))
    }
    pub fn camera_observation(&self) -> Result<String, String> {
        serde_json::to_string(&self.lock()?.camera_observation()).map_err(|e| e.to_string())
    }
    pub fn camera_orbit(&mut self, s: &str, p: &str, y: f32, x: f32) -> Result<(), String> {
        self.lock()?
            .camera_orbit(s, p, y, x)
            .map_err(|e| format!("{e:?}"))
    }
    pub fn camera_zoom(&mut self, s: &str, p: &str, d: f32) -> Result<(), String> {
        self.lock()?
            .camera_zoom(s, p, d)
            .map_err(|e| format!("{e:?}"))
    }
    pub fn camera_lighting(
        &mut self,
        session: &str,
        plugin: &str,
        mode: &str,
    ) -> Result<(), String> {
        self.lock()?
            .set_camera_lighting(session, plugin, mode)
            .map_err(|e| format!("{e:?}"))
    }
    pub fn camera_render_status(&self) -> Result<String, String> {
        serde_json::to_string(&self.lock()?.camera_render_status()).map_err(|e| e.to_string())
    }
    pub fn camera_lighting_mode(&self) -> Result<String, String> {
        Ok(self.lock()?.camera_lighting().into())
    }
    pub fn camera_view(&mut self, session: &str, plugin: &str, mode: &str) -> Result<(), String> {
        self.lock()?
            .set_camera_view(session, plugin, mode)
            .map_err(|e| format!("{e:?}"))
    }

    pub fn register_asset(&mut self, id: &str, path: &str, kind: &str) -> Result<(), String> {
        let kind = match kind {
            "model" => AssetKind::Model,
            "texture" => AssetKind::Texture,
            _ => return Err("InvalidAsset".into()),
        };
        self.lock()?
            .register_asset(
                id,
                AssetDescriptor {
                    kind,
                    path: path.to_owned(),
                },
            )
            .map_err(|e| format!("{e:?}"))
    }

    pub fn set_visual(
        &mut self,
        session: &str,
        plugin: &str,
        target: &str,
        spec_json: &str,
    ) -> Result<(), String> {
        if spec_json.len() > 4096 {
            return Err("InvalidVisual".into());
        }
        let spec = serde_json::from_str(spec_json).map_err(|_| "InvalidVisual".to_owned())?;
        self.lock()?
            .set_visual(session, plugin, target, spec)
            .map_err(|e| format!("{e:?}"))
    }

    pub fn tune_stellar(
        &mut self,
        session: &str,
        plugin: &str,
        target: &str,
        json: &str,
    ) -> Result<(), String> {
        if json.len() > 32768 {
            return Err("InvalidVisual".into());
        }
        let tuning = serde_json::from_str(json).map_err(|_| "InvalidVisual".to_owned())?;
        self.lock()?
            .tune_stellar(session, plugin, target, tuning)
            .map_err(|e| format!("{e:?}"))
    }
    pub fn visual_status(&self, target: &str) -> Result<String, String> {
        let core = self.lock()?;
        let status = core.visual_status(target).map_err(|e| format!("{e:?}"))?;
        serde_json::to_string(&status).map_err(|_| "InvalidVisual".to_owned())
    }

    pub fn owned_visual_status(
        &self,
        session: &str,
        plugin: &str,
        target: &str,
    ) -> Result<String, String> {
        let core = self.lock()?;
        let status = core
            .owned_visual_status(session, plugin, target)
            .map_err(|e| format!("{e:?}"))?;
        serde_json::to_string(&status).map_err(|_| "InvalidVisual".to_owned())
    }

    pub fn publish_object(
        &mut self,
        session: &str,
        plugin: &str,
        target: &str,
        state_json: &str,
    ) -> Result<(), String> {
        if state_json.len() > 8192 {
            return Err("InvalidState: payload too large".into());
        }
        let state = serde_json::from_str(state_json)
            .map_err(|_| "InvalidState: malformed sample".to_owned())?;
        self.lock()?
            .publish_object(session, plugin, target, state)
            .map_err(|e| format!("{e:?}"))
    }

    pub fn remove_object(
        &mut self,
        session: &str,
        plugin: &str,
        target: &str,
    ) -> Result<(), String> {
        self.lock()?
            .remove_object(session, plugin, target)
            .map_err(|e| format!("{e:?}"))
    }

    pub fn focus(&mut self, session: &str, plugin: &str, target: &str) -> Result<(), String> {
        self.lock()?
            .focus(session, plugin, target)
            .map_err(|e| format!("{e:?}"))
    }

    pub fn focused_object(&self) -> Result<Option<String>, String> {
        Ok(self.lock()?.focused_object().map(str::to_owned))
    }

    pub fn state_at(&self, target: &str, epoch: f64) -> Result<String, String> {
        let core = self.lock()?;
        let state = core
            .object_state_at(target, epoch)
            .map_err(|e| format!("{e:?}"))?;
        serde_json::to_string(state).map_err(|_| "InvalidState".to_owned())
    }

    pub fn seek(&mut self, session: &str, plugin: &str, epoch: f64) -> Result<(), String> {
        self.lock()?
            .seek(session, plugin, epoch)
            .map_err(|e| format!("{e:?}"))
    }

    pub fn set_playback(
        &mut self,
        session: &str,
        plugin: &str,
        playing: bool,
        rate: f64,
    ) -> Result<(), String> {
        self.lock()?
            .set_playback(session, plugin, playing, rate)
            .map_err(|e| format!("{e:?}"))
    }

    pub fn tick(&mut self, elapsed: f64) -> Result<(), String> {
        self.lock()?.tick(elapsed).map_err(|e| format!("{e:?}"))
    }
    pub fn epoch(&self) -> Result<f64, String> {
        Ok(self.lock()?.clock().epoch())
    }
    pub fn playing(&self) -> Result<bool, String> {
        Ok(self.lock()?.clock().is_playing())
    }
    pub fn set_starfield(
        &mut self,
        plugin: &str,
        session: &str,
        layer: &str,
        payload: Option<String>,
    ) -> Result<(), String> {
        let spec = payload
            .map(|json| serde_json::from_str::<crate::StarfieldSpec>(&json))
            .transpose()
            .map_err(|e| e.to_string())?;
        self.lock()?
            .set_starfield(plugin, session, layer, spec)
            .map_err(|e| format!("{e:?}"))
    }
    pub fn set_environment(
        &mut self,
        plugin: &str,
        session: &str,
        payload: Option<String>,
    ) -> Result<(), String> {
        let spec = payload
            .map(|json| serde_json::from_str::<crate::EnvironmentSpec>(&json))
            .transpose()
            .map_err(|e| e.to_string())?;
        self.lock()?
            .set_environment(plugin, session, spec)
            .map_err(|e| format!("{e:?}"))
    }
    pub fn environment_status(&self) -> Result<String, String> {
        Ok(self.lock()?.environment_status.to_string())
    }
    pub fn starfield_count(&self) -> Result<usize, String> {
        Ok(self.lock()?.starfield_count())
    }
    pub fn release_session(&mut self, session: &str) -> Result<(), String> {
        self.lock()?.release_session(session);
        Ok(())
    }
}

#[cfg(test)]
mod picking_tests {
    use super::*;
    use crate::picking::{PickFrame, PickShape, PickTarget};
    #[test]
    fn host_pick_revalidates_failed_removed_objects_and_stopped_renderer() {
        let mut bridge = WasmCore::new();
        #[cfg(feature = "browser-render")]
        {
            bridge.renderer_stop = Some(std::sync::Arc::new(std::sync::atomic::AtomicBool::new(
                false,
            )));
        }
        bridge
            .open_session("s", "source.test", false, true, false, true)
            .unwrap();
        bridge.publish_object("s", "source.test", "earth", r#"{"positionKm":[0,0,0],"radiusKm":1,"epochTdbSeconds":0,"coverageTdbSeconds":[0,1],"frame":"ICRF","source":"test"}"#).unwrap();
        *bridge.picks.lock().unwrap() = PickFrame {
            viewport: [100., 100.],
            targets: vec![PickTarget {
                id: "earth".into(),
                depth: 1.,
                shape: PickShape::Disc {
                    center: [50., 50.],
                    radius: 10.,
                },
            }],
        };
        assert_eq!(
            bridge.pick_object(0.5, 0.5).unwrap().as_deref(),
            Some("earth")
        );
        assert!(bridge.pick_object(f64::NAN, 0.5).is_err());
        bridge
            .set_visual("s", "source.test", "earth", r#"{"kind":"sphere"}"#)
            .unwrap();
        {
            let mut core = bridge.lock().unwrap();
            let revision = core.visual_assignment("earth").unwrap().revision;
            core.record_visual_status("earth", revision, crate::VisualPhase::Failed, None);
        }
        assert_eq!(bridge.pick_object(0.5, 0.5).unwrap(), None);
        bridge.release_session("s").unwrap();
        assert_eq!(bridge.pick_object(0.5, 0.5).unwrap(), None);
        #[cfg(feature = "browser-render")]
        {
            bridge.stop_renderer();
            assert_eq!(bridge.pick_object(0.5, 0.5).unwrap(), None);
            assert!(bridge.picks.lock().unwrap().targets.is_empty());
        }
    }
}
