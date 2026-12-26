//! Scenario: the sync driven over a fake source that answers from the same
//! fixture the request-count test serves over HTTP, and records each call with
//! its arguments, its dispatch and the step running when it was made.
//!
//! Expected behaviour: the calls come in the order the steps run, a 401 is
//! confirmed through the source before anything parks, and a cancel or a
//! sign-out stops the run before the next step asks anything.

use super::sync_request_counts_tests::{
    activities_body, census_body, curve_body, detail_body, intervals_body, profile_body,
};
use super::*;
use crate::net::intervals::wire::{
    AthleteRecord, CensusRecord, WellnessRecord, activity_counts_by_year,
};
use crate::net::types::{ActivityCensusEntry, ActivityHistorySummary, ParsedStreams, StreamDto};
use crate::poison::Recover;
use serde_json::json;

#[derive(Debug, Clone, PartialEq)]
struct Call {
    method: &'static str,
    args: Vec<String>,
    dispatch: Option<Dispatch>,
    step: Option<FfiSyncStep>,
}

/// What the fake does inside its census answer, before it answers.
#[derive(Clone, Copy, PartialEq)]
enum DuringCensus {
    Nothing,
    SignOut,
    Park,
    Cancel,
}

/// What the fake does on each detail request made during the record activity
/// walk, the sync's last step, before it answers.
#[derive(Clone, Copy, PartialEq)]
enum DuringLastStep {
    Nothing,
    Cancel,
    SwitchAthlete,
}

struct FakeSource<'a> {
    svc: &'a SyncService,
    profile: serde_json::Value,
    census: serde_json::Value,
    activities: serde_json::Value,
    refuse: Option<&'static str>,
    rejected: bool,
    during_census: DuringCensus,
    during_last_step: DuringLastStep,
    transport: Transport,
    calls: Mutex<Vec<Call>>,
}

impl<'a> FakeSource<'a> {
    fn new(svc: &'a SyncService) -> Self {
        Self {
            svc,
            profile: profile_body(),
            census: census_body(),
            activities: activities_body(),
            refuse: None,
            rejected: false,
            during_census: DuringCensus::Nothing,
            during_last_step: DuringLastStep::Nothing,
            transport: crate::net::recording_source::unreachable_transport(),
            calls: Mutex::new(Vec::new()),
        }
    }

    fn note(
        &self,
        method: &'static str,
        args: &[&str],
        dispatch: Option<Dispatch>,
    ) -> Result<(), NetError> {
        self.calls.lock_recover().push(Call {
            method,
            args: args.iter().map(|a| a.to_string()).collect(),
            dispatch,
            step: self.svc.snapshot().step,
        });
        match self.refuse {
            Some(refused) if refused == method => Err(NetError::Unauthorized),
            _ => Ok(()),
        }
    }

    fn calls(&self) -> Vec<Call> {
        self.calls.lock_recover().clone()
    }

    fn methods(&self) -> Vec<&'static str> {
        self.calls().iter().map(|c| c.method).collect()
    }
}

impl Source for FakeSource<'_> {
    fn account(&self) -> &str {
        "i1"
    }

    fn transport(&self) -> &Transport {
        &self.transport
    }

    async fn confirm_rejected(&self) -> bool {
        self.calls.lock_recover().push(Call {
            method: "confirm_rejected",
            args: Vec::new(),
            dispatch: None,
            step: self.svc.snapshot().step,
        });
        self.rejected
    }

    fn cooldown_until(
        &self,
        _now: chrono::DateTime<chrono::Utc>,
    ) -> Option<chrono::DateTime<chrono::Utc>> {
        None
    }

    fn refusal_lifts_at(
        &self,
        _e: &NetError,
        _now: chrono::DateTime<chrono::Utc>,
    ) -> Option<chrono::DateTime<chrono::Utc>> {
        None
    }

    async fn current_athlete(&self, dispatch: Dispatch) -> Result<AthleteRecord, NetError> {
        self.note("current_athlete", &[], Some(dispatch))?;
        Ok(AthleteRecord {
            id: "i1".into(),
            ..AthleteRecord::default()
        })
    }

    async fn athlete_body(&self, dispatch: Dispatch) -> Result<String, NetError> {
        self.note("athlete", &[], Some(dispatch))?;
        Ok(self.profile.to_string())
    }

    async fn sport_settings_body(&self, dispatch: Dispatch) -> Result<String, NetError> {
        self.note("sport_settings", &[], Some(dispatch))?;
        Ok("[]".into())
    }

    async fn fitness_model_events_body(&self, dispatch: Dispatch) -> Result<String, NetError> {
        self.note("fitness_model_events", &[], Some(dispatch))?;
        Ok("[]".into())
    }

    async fn wellness(
        &self,
        oldest: &str,
        newest: &str,
        dispatch: Dispatch,
    ) -> Result<Vec<(WellnessRecord, String)>, NetError> {
        self.note("wellness", &[oldest, newest], Some(dispatch))?;
        Ok(Vec::new())
    }

    async fn census(
        &self,
        today: &str,
        dispatch: Dispatch,
    ) -> Result<ActivityHistorySummary, NetError> {
        match self.during_census {
            DuringCensus::Nothing => {}
            DuringCensus::SignOut => self.svc.clear_credentials(),
            DuringCensus::Park => self.svc.park_auth_expired_now(),
            DuringCensus::Cancel => self.svc.request_cancel(),
        }
        self.note("census", &[today], Some(dispatch))?;
        let acts: Vec<CensusRecord> =
            serde_json::from_value(self.census.clone()).expect("census fixture");
        Ok(ActivityHistorySummary {
            oldest: crate::net::intervals::wire::oldest_activity_date(&acts),
            counts_by_year: activity_counts_by_year(&acts),
            entries: acts.iter().map(ActivityCensusEntry::from).collect(),
        })
    }

    async fn activities(
        &self,
        oldest: &str,
        newest: &str,
        include_stats: bool,
        limit: Option<u32>,
        dispatch: Dispatch,
    ) -> Result<Vec<(ActivityRecord, String)>, NetError> {
        let limit = format!("{limit:?}");
        let stats = include_stats.to_string();
        self.note(
            "activities",
            &[oldest, newest, &stats, &limit],
            Some(dispatch),
        )?;
        endpoints::split_page(self.activities.to_string().as_bytes())
    }

    async fn activity_body(&self, upstream: &str, dispatch: Dispatch) -> Result<String, NetError> {
        if self.svc.snapshot().step == Some(FfiSyncStep::RecordActivities) {
            match self.during_last_step {
                DuringLastStep::Nothing => {}
                DuringLastStep::Cancel => self.svc.request_cancel(),
                DuringLastStep::SwitchAthlete => {
                    self.svc
                        .set_credentials(AuthKind::ApiKey, "secret".into(), "i2".into());
                }
            }
        }
        self.note("activity_body", &[upstream], Some(dispatch))?;
        let mut body = detail_body();
        body["id"] = json!(upstream);
        Ok(body.to_string())
    }

    async fn activity_bodies_in_bulk(
        &self,
        upstream: &[String],
        dispatch: Dispatch,
    ) -> Result<Vec<endpoints::BulkActivityBodies>, NetError> {
        let ids = upstream.join(",");
        self.note("bulk", &[&ids], Some(dispatch))?;
        // Left out, so each body is asked alone, as the HTTP fixture answers.
        Ok(Vec::new())
    }

    async fn streams_body(
        &self,
        upstream: &str,
        types: &str,
        dispatch: Dispatch,
    ) -> Result<String, NetError> {
        self.note("streams_body", &[upstream, types], Some(dispatch))?;
        Ok("[]".into())
    }

    async fn streams(
        &self,
        upstream: &str,
        types: &str,
        dispatch: Dispatch,
    ) -> Result<ParsedStreams, NetError> {
        self.note("streams", &[upstream, types], Some(dispatch))?;
        Ok(ParsedStreams::default())
    }

    async fn stream_series(
        &self,
        upstream: &str,
        types: &str,
        dispatch: Dispatch,
    ) -> Result<Vec<StreamDto>, NetError> {
        self.note("stream_series", &[upstream, types], Some(dispatch))?;
        Ok(Vec::new())
    }

    async fn streams_bytes(
        &self,
        upstream: &str,
        types: &str,
        dispatch: Dispatch,
    ) -> Result<Vec<u8>, NetError> {
        self.note("streams_bytes", &[upstream, types], Some(dispatch))?;
        Ok(b"[]".to_vec())
    }

    async fn altitude(
        &self,
        upstream: &str,
        dispatch: Dispatch,
    ) -> Result<Option<ParsedStreams>, NetError> {
        self.note("altitude", &[upstream], Some(dispatch))?;
        Ok(None)
    }

    async fn time_stream(&self, upstream: &str, dispatch: Dispatch) -> Result<Vec<u32>, NetError> {
        self.note("time_stream", &[upstream], Some(dispatch))?;
        Ok(Vec::new())
    }

    async fn original_file(&self, upstream: &str, dispatch: Dispatch) -> Result<Vec<u8>, NetError> {
        self.note("original_file", &[upstream], Some(dispatch))?;
        Ok(Vec::new())
    }

    async fn intervals_body(&self, upstream: &str, dispatch: Dispatch) -> Result<String, NetError> {
        self.note("intervals_body", &[upstream], Some(dispatch))?;
        Ok(intervals_body().to_string())
    }

    async fn calendar(
        &self,
        oldest: &str,
        newest: &str,
        dispatch: Dispatch,
    ) -> Result<Vec<(String, String, String)>, NetError> {
        self.note("calendar", &[oldest, newest], Some(dispatch))?;
        Ok(Vec::new())
    }

    async fn calendar_event(
        &self,
        event_id: &str,
        dispatch: Dispatch,
    ) -> Result<Option<String>, NetError> {
        self.note("calendar_event", &[event_id], Some(dispatch))?;
        Ok(None)
    }

    async fn calendar_index(
        &self,
        oldest: &str,
        newest: &str,
        dispatch: Dispatch,
    ) -> Result<Vec<crate::persistence::calendar_store::IndexRow>, NetError> {
        self.note("calendar_index", &[oldest, newest], Some(dispatch))?;
        Ok(Vec::new())
    }

    async fn power_curves(
        &self,
        sport: &str,
        curves: &str,
        dispatch: Dispatch,
    ) -> Result<String, NetError> {
        self.note("power_curves", &[sport, curves], Some(dispatch))?;
        Ok(curve_body().to_string())
    }

    async fn pace_curves(
        &self,
        sport: &str,
        curves: &str,
        gap: bool,
        dispatch: Dispatch,
    ) -> Result<String, NetError> {
        let gap = gap.to_string();
        self.note("pace_curves", &[sport, curves, &gap], Some(dispatch))?;
        Ok(curve_body().to_string())
    }
}

fn signed_in() -> SyncService {
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    svc
}

fn run(svc: &SyncService, source: &FakeSource<'_>) {
    crate::runtime::block_on(perform_sync_from(
        svc,
        crate::persistence::engine_install(),
        source,
        false,
    ));
}

#[test]
fn a_401_on_the_census_confirmed_parks_the_service() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("sync_source_census_401.db");
    let svc = signed_in();
    let mut source = FakeSource::new(&svc);
    source.refuse = Some("census");
    source.rejected = true;

    run(&svc, &source);

    assert_eq!(
        source.methods(),
        [
            "athlete",
            "sport_settings",
            "fitness_model_events",
            "wellness",
            "census",
            "confirm_rejected"
        ]
    );
    assert_eq!(svc.snapshot().state, SyncState::AuthExpired);
    assert_eq!(
        svc.claim_slot().err(),
        Some(FfiStartOutcome::NotConfigured),
        "the latch refuses the next run"
    );
}

/// Scenario: both sources are connected and intervals.icu answers 401 on its
/// census, whether or not the rejection is confirmed.
///
/// Expected behaviour: Garmin's pull is still started once, and a refresh
/// starts it forced.
#[test]
fn a_rejected_run_still_starts_garmin_and_a_refresh_forces_it() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("sync_source_garmin_401.db");
    for rejected in [true, false] {
        let svc = signed_in();
        let mut source = FakeSource::new(&svc);
        source.refuse = Some("census");
        source.rejected = rejected;
        take_garmin_starts();

        run(&svc, &source);

        assert_eq!(take_garmin_starts(), [false]);
    }

    let svc = signed_in();
    let mut source = FakeSource::new(&svc);
    source.refuse = Some("census");
    crate::runtime::block_on(perform_sync_from(
        &svc,
        crate::persistence::engine_install(),
        &source,
        true,
    ));
    assert_eq!(take_garmin_starts(), [true]);
}

/// Scenario: another path parks the credential while the census is answering,
/// so the next step finds the park and the run ends there.
///
/// Expected behaviour: Garmin's pull still starts, since the run ended on a
/// rejected credential and not on the athlete's own stop.
#[test]
fn a_park_from_another_path_mid_run_still_starts_garmin() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("sync_source_park_mid.db");
    let svc = signed_in();
    let mut source = FakeSource::new(&svc);
    source.during_census = DuringCensus::Park;
    take_garmin_starts();

    run(&svc, &source);

    assert_eq!(source.methods().last(), Some(&"census"));
    assert_eq!(take_garmin_starts(), [false]);
}

/// Scenario: the athlete cancels while the census is answering, so the run
/// stops before its next step.
///
/// Expected behaviour: a deliberate stop starts no Garmin pull, so a cancel
/// does not restart Garmin behind the athlete's back.
#[test]
fn a_cancel_mid_run_starts_no_garmin() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("sync_source_cancel_mid.db");
    let svc = signed_in();
    let mut source = FakeSource::new(&svc);
    source.during_census = DuringCensus::Cancel;
    take_garmin_starts();

    run(&svc, &source);

    assert_eq!(source.methods().last(), Some(&"census"));
    assert!(
        take_garmin_starts().is_empty(),
        "a cancelled run started a Garmin pull"
    );
}

/// Scenario: the credential is already parked when the run begins, so the run
/// ends at its first check and sends nothing.
///
/// Expected behaviour: Garmin's pull still starts, as it does for a run that
/// the park ends mid-way.
#[test]
fn a_run_begun_on_a_parked_credential_still_starts_garmin() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("sync_source_parked_start.db");
    let svc = signed_in();
    svc.park_auth_expired_now();
    let source = FakeSource::new(&svc);
    take_garmin_starts();

    run(&svc, &source);

    assert!(source.methods().is_empty());
    assert_eq!(take_garmin_starts(), [false]);
}

#[test]
fn a_sign_out_inside_the_census_asks_nothing_after_it() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("sync_source_sign_out.db");
    let svc = signed_in();
    let mut source = FakeSource::new(&svc);
    source.during_census = DuringCensus::SignOut;

    run(&svc, &source);

    assert_eq!(source.methods().last(), Some(&"census"));
    assert!(
        take_garmin_starts().is_empty(),
        "a signed-out athlete's run starts no pull"
    );
}

/// The last step of a sync is the record activity walk, which owes one
/// activity here. The walk asks the process-wide service whether the athlete is
/// still signed in, not the service the test drives, so the athlete is signed
/// in there as well.
fn sign_in_and_owe_one_record_activity() {
    SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    crate::persistence::with_persistent_engine(|e| e.sign_in_for_test("i1").unwrap()).unwrap();
    super::record_dependency_auth::owe(&["old-1"]);
}

/// Scenario: a cancel lands inside the last step, the record activity walk,
/// which then ends without an error.
///
/// Expected behaviour: the run settles unsuccessfully, so the last clean sync
/// time is not written.
#[test]
fn a_cancel_inside_the_last_step_is_not_a_clean_sync() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("sync_source_cancel_last.db");
    sign_in_and_owe_one_record_activity();
    let svc = signed_in();
    let mut source = FakeSource::new(&svc);
    source.during_last_step = DuringLastStep::Cancel;

    run(&svc, &source);

    assert_eq!(source.methods().last(), Some(&"streams"));
    let s = svc.snapshot();
    assert_eq!(s.state, SyncState::Idle);
    assert_eq!(s.last_error, None, "a cancel is not a failure");
    assert_eq!(
        s.last_success_at, None,
        "a cut short run stamped a clean sync"
    );
    clear_test_credentials();
}

/// Scenario: a second athlete signs in inside the last step, which the walk
/// does not treat as a cancel.
///
/// Expected behaviour: the run is not a clean sync for the athlete it began
/// for, so it stamps nothing.
#[test]
fn a_switch_of_athlete_inside_the_last_step_is_not_a_clean_sync() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("sync_source_switch_last.db");
    sign_in_and_owe_one_record_activity();
    let svc = signed_in();
    let mut source = FakeSource::new(&svc);
    source.during_last_step = DuringLastStep::SwitchAthlete;

    run(&svc, &source);

    assert_eq!(source.methods().last(), Some(&"streams"));
    let s = svc.snapshot();
    assert_eq!(s.last_error, None);
    assert_eq!(s.last_success_at, None, "a run for another athlete stamped");
    clear_test_credentials();
}

/// Expected behaviour: the same walk with nothing interrupting it settles
/// clean and stamps the time, so the two tests above fail for the interruption
/// and not for a run that never gets that far.
#[test]
fn an_uninterrupted_last_step_is_a_clean_sync() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("sync_source_clean_last.db");
    sign_in_and_owe_one_record_activity();
    let svc = signed_in();
    let source = FakeSource::new(&svc);

    run(&svc, &source);

    assert_eq!(source.methods().last(), Some(&"streams"));
    let s = svc.snapshot();
    assert_eq!(s.last_error, None);
    assert!(s.last_success_at.is_some(), "a clean run stamped nothing");
    clear_test_credentials();
}
