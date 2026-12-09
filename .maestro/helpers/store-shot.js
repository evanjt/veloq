/* eslint-disable no-undef, no-var -- Maestro's script runtime supplies http, PORT and SHOT */
// Maestro refuses a POST that carries no body, so the empty body is explicit.
var response = http.post('http://127.0.0.1:' + PORT + '/shot/' + SHOT, { body: '' });
if (!response.ok) {
  throw new Error('store shot ' + SHOT + ' failed: ' + response.status);
}
