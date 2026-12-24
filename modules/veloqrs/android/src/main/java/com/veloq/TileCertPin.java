package com.veloq;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;

/**
 * Whether a certificate the WebView could not verify is the tile listener's.
 *
 * <p>The listener serves a self-signed certificate for 127.0.0.1 drawn once per
 * process. The WebView proceeds past its error only for that host and only when
 * the certificate's DER hashes to the fingerprint the engine reports. Any other
 * host, any other certificate and a missing certificate or fingerprint are
 * refused.
 */
public final class TileCertPin {

  /** The only host the listener binds. */
  static final String HOST = "127.0.0.1";

  private TileCertPin() {}

  /**
   * True when {@code host} is the loopback listener and {@code der} hashes to
   * {@code fingerprint}, the lowercase hex SHA-256 the engine reports.
   */
  public static boolean accepts(String host, byte[] der, String fingerprint) {
    if (!HOST.equals(host) || der == null || der.length == 0) return false;
    if (fingerprint == null || fingerprint.isEmpty()) return false;
    byte[] hash;
    try {
      hash = MessageDigest.getInstance("SHA-256").digest(der);
    } catch (NoSuchAlgorithmException e) {
      return false;
    }
    StringBuilder hex = new StringBuilder(hash.length * 2);
    for (byte b : hash) hex.append(String.format(Locale.ROOT, "%02x", b));
    return MessageDigest.isEqual(
        hex.toString().getBytes(java.nio.charset.StandardCharsets.US_ASCII),
        fingerprint.toLowerCase(Locale.ROOT).getBytes(java.nio.charset.StandardCharsets.US_ASCII));
  }

  /**
   * The certificate's DER. From API 29 the platform hands it over; before that
   * it is the {@code x509-certificate} entry of {@code SslCertificate.saveState}.
   */
  public static byte[] derOf(android.net.http.SslCertificate certificate) {
    if (certificate == null) return null;
    if (android.os.Build.VERSION.SDK_INT >= 29) {
      java.security.cert.X509Certificate x509 = certificate.getX509Certificate();
      if (x509 == null) return null;
      try {
        return x509.getEncoded();
      } catch (java.security.cert.CertificateEncodingException e) {
        return null;
      }
    }
    android.os.Bundle state = android.net.http.SslCertificate.saveState(certificate);
    return state == null ? null : state.getByteArray("x509-certificate");
  }
}
