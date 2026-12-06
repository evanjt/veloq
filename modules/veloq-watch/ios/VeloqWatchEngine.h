#ifndef VeloqWatchEngine_h
#define VeloqWatchEngine_h

#include <stdint.h>

// The engine's C entries for a watch, out of the Rust static library the app
// links through the Veloqrs pod. This pod does not depend on that pod, so the
// signatures are declared here, and the symbols resolve when the app links.

/// Answer one link request, a NUL-terminated UTF-8 string. The reply is freed
/// with `veloq_watch_free`; null for a null request.
char *veloq_watch_answer(const char *request);

/// Answer one link request, opening the engine over the database at `db_path`
/// when it is closed, so a request that woke the app is answered with no
/// JavaScript. The reply is the link's, carrying the request's own id. Null
/// when there is no database file, the engine will not open or an argument is
/// null, and then the watch keeps the last answer it holds. Blocks, so call it
/// off the main thread. Freed with `veloq_watch_free`.
char *veloq_watch_answer_at(const char *db_path, const char *request);

/// The reply to a watch that speaks versions `min` through `max`: the highest
/// version both hold, or a refusal naming both ranges. Freed with
/// `veloq_watch_free`.
char *veloq_watch_hello(uint32_t min, uint32_t max);

/// Free a string the three entries above returned.
void veloq_watch_free(char *reply);

#endif
