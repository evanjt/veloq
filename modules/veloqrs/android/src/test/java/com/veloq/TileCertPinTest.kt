package com.veloq

import java.security.MessageDigest
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Scenario: the WebView cannot verify the tile listener's self-signed
 * certificate and asks the client whether to proceed.
 *
 * Expected behaviour: it proceeds for 127.0.0.1 with the certificate the engine
 * reported, and for nothing else.
 */
class TileCertPinTest {

  private val der = byteArrayOf(1, 2, 3, 4, 5)
  private val fingerprint =
    MessageDigest.getInstance("SHA-256").digest(der).joinToString("") { "%02x".format(it) }

  @Test
  fun the_matching_certificate_on_loopback_is_accepted() {
    assertTrue(TileCertPin.accepts("127.0.0.1", der, fingerprint))
  }

  @Test
  fun an_uppercase_fingerprint_still_matches() {
    assertTrue(TileCertPin.accepts("127.0.0.1", der, fingerprint.uppercase()))
  }

  @Test
  fun another_host_is_refused() {
    assertFalse(TileCertPin.accepts("tiles.example.com", der, fingerprint))
    assertFalse(TileCertPin.accepts("localhost", der, fingerprint))
    assertFalse(TileCertPin.accepts(null, der, fingerprint))
  }

  @Test
  fun another_certificate_is_refused() {
    assertFalse(TileCertPin.accepts("127.0.0.1", byteArrayOf(9, 9, 9), fingerprint))
  }

  @Test
  fun a_missing_certificate_or_fingerprint_is_refused() {
    assertFalse(TileCertPin.accepts("127.0.0.1", null, fingerprint))
    assertFalse(TileCertPin.accepts("127.0.0.1", ByteArray(0), fingerprint))
    assertFalse(TileCertPin.accepts("127.0.0.1", der, null))
    assertFalse(TileCertPin.accepts("127.0.0.1", der, ""))
  }
}
