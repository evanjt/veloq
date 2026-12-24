#ifndef VeloqWidgetRefreshEngine_h
#define VeloqWidgetRefreshEngine_h

#include <stdbool.h>
#include <stdint.h>

// The engine's C entries the background refresh calls, out of the Rust static
// library the app links through the Veloqrs pod. This pod does not depend on
// that pod, so the signatures are declared here, and the symbols resolve when
// the app links.

/// Open the engine at `db_path`, pull the last fortnight of wellness and
/// compose the widget snapshot. The credential arguments are the keychain
/// items as read, null for any that is absent. Returns the JSON
/// `{"status": ..., "snapshot": {...}}`, or null when there is nothing to write.
/// The caller hands a non-null answer to `veloq_push_string_free`.
char *_Nullable veloq_widget_refresh(
    const char *_Nullable db_path,
    const char *_Nullable access_token,
    const char *_Nullable api_key,
    const char *_Nullable athlete_id);

void veloq_push_string_free(char *_Nullable text);

/// Open the engine at `db_path` with no credential, leaving an open engine as it
/// is. False when it will not open.
bool veloq_engine_open(const char *_Nullable db_path);

/// Hold the Garmin key read out of the keychain for this process, null when the
/// item was absent. A key the process already holds is not replaced.
void veloq_push_hold_garmin_key(const char *_Nullable garmin_key);

/// The background Garmin check, after the engine is open and the Garmin key is
/// held: lists the last two days, stores and announces each new ride within
/// `deadline_ms`, and answers every entry still owed as the JSON
/// `{"outcome", "stored", "holdUntil", "token", "owed": [{"key", "title", "body"}]}`,
/// with the outcome `off` and nothing sent when notifications are off or the
/// athlete has not chosen the check. `kept_token` is the token the keychain
/// kept from an earlier check, null for none; `token` in the answer is the one
/// to keep when it differs. The caller hands a non-null answer to
/// `veloq_push_string_free`.
char *_Nullable veloq_garmin_check(const char *_Nullable kept_token, uint32_t deadline_ms);

/// Record that the owed entry for `key` was posted with this title and body.
void veloq_garmin_confirm_posted(
    const char *_Nullable key,
    const char *_Nullable title,
    const char *_Nullable body);

/// The app entered the background: a suspension may now be prepared.
void veloq_engine_entered_background(void);

/// Stop the engine writing and wait up to `deadline_ms` for the writes in
/// flight to end. True when none is left open.
bool veloq_engine_prepare_for_suspension(uint32_t deadline_ms);

/// Start the engine writing again.
void veloq_engine_resume_after_suspension(void);

/// A wake out of front: the engine answers again for the task's window while
/// the app stays in the background. True when it is open.
bool veloq_engine_resume_for_wake(void);

/// A wake is done: give back its hold and stop the engine unless another wake
/// still holds it. `stop_now` stops it whatever else holds it, for a wake the
/// system cut short. Blocks for up to `deadline_ms`.
bool veloq_engine_release_wake(uint32_t deadline_ms, bool stop_now);

/// Stop the engine for a suspension unless a wake holds it, which then stops it
/// when it ends. Blocks for up to `deadline_ms`.
bool veloq_engine_stop_unless_held(uint32_t deadline_ms);

/// The import job's phase and counts as one JSON object, null when the string
/// could not be made. The caller hands it to `veloq_push_string_free`.
char *_Nullable veloq_import_progress(void);

#endif
