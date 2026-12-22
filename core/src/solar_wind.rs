use bevy::platform::time::Instant;

pub(crate) struct Sample {
    received: Instant,
    age: f64,
    received_tdb: f64,
    speed: f32,
    density: f32,
}

impl Sample {
    pub fn new(unix: f64, speed: f32, density: f32, now: f64) -> Option<Self> {
        let age = now - unix;
        if !(0.0..=900.).contains(&age)
            || !(100.0..=3000.).contains(&speed)
            || !(0.01..=1000.).contains(&density)
            || now.abs() > 1e10
        {
            return None;
        }
        Some(Self {
            received: Instant::now(),
            age,
            received_tdb: hifitime::Epoch::from_unix_seconds(now).to_tdb_seconds(),
            speed,
            density,
        })
    }

    pub fn factors(&self, epoch: f64) -> [f32; 2] {
        self.at(epoch, self.received.elapsed().as_secs_f64())
    }

    fn at(&self, epoch: f64, elapsed: f64) -> [f32; 2] {
        if self.age + elapsed > 900. || (epoch - self.received_tdb - elapsed).abs() > 60. {
            return [1.; 2];
        }
        // L1 is a display modulation, not a measurement at the solar surface.
        [
            (self.speed / 400.).clamp(0.5, 2.5),
            (self.density / 5.).sqrt().clamp(0.5, 2.),
        ]
    }
}

#[derive(Default)]
pub(crate) struct Flow {
    phase: f64,
    speed_delta: f32,
    gain_delta: f32,
}

impl Flow {
    pub fn advance(&mut self, factors: [f32; 2], dt: f32, rate: f32, span: f32) -> (f32, f32) {
        let blend = 1. - (-dt.min(0.1) / 3.).exp();
        self.speed_delta += (factors[0] - 1. - self.speed_delta) * blend;
        self.gain_delta += (factors[1] - 1. - self.gain_delta) * blend;
        // Integrate speed, so a new observation never rescales past motion.
        self.phase =
            (self.phase + f64::from(dt * rate * (1. + self.speed_delta) / span.max(1.))).fract();
        (self.phase as f32, 1. + self.gain_delta)
    }
}

#[test]
fn observations_expire_and_only_modulate_live_time() {
    let now = 1790000000.;
    let sample = Sample::new(now - 300., 800., 20., now).unwrap();
    let epoch = sample.received_tdb;
    assert_eq!(sample.at(epoch, 0.), [2., 2.]);
    for offset in [-3600., 3600.] {
        assert_eq!(sample.at(epoch + offset, 0.), [1.; 2]);
    }
    assert_eq!(sample.at(epoch + 601., 601.), [1.; 2]);
    assert!(Sample::new(now, f32::NAN, 1., now).is_none());
    assert!(Sample::new(now + 5., 300., 1., now).is_none());
}

#[test]
fn flow_is_continuous_and_pauses() {
    let mut flow = Flow::default();
    let first = flow.advance([1.; 2], 0.1, 1., 10.);
    assert_eq!(flow.advance([2.; 2], 0., 1., 10.), first);
    let next = flow.advance([2.; 2], 0.1, 1., 10.);
    assert!((0.02..0.021).contains(&next.0));
    assert!((1.01..1.04).contains(&next.1));
}
