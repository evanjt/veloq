package com.example.shareprobe.reader;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/** Tries to read the address it is handed, by a share or by `--es uri`, and logs the outcome. */
public class Read extends Activity {
  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    Intent intent = getIntent();
    String how = Intent.ACTION_SEND.equals(intent.getAction()) ? "chosen" : "asked";
    Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
    if (uri == null) uri = Uri.parse(intent.getStringExtra("uri"));
    String who = getPackageName() + " (" + how + ")";
    try (InputStream in = getContentResolver().openInputStream(uri)) {
      ByteArrayOutputStream bytes = new ByteArrayOutputStream();
      byte[] chunk = new byte[4096];
      for (int n; (n = in.read(chunk)) > 0; ) bytes.write(chunk, 0, n);
      Log.i("SHAREPROBE", "read OK by " + who + ": " + bytes.toString("UTF-8"));
    } catch (SecurityException e) {
      Log.i("SHAREPROBE", "read DENIED to " + who + ": SecurityException");
    } catch (Exception e) {
      Log.i("SHAREPROBE", "read FAILED for " + who + ": " + e);
    }
    finish();
  }
}
