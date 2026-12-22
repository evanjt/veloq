package com.example.shareprobe.sender;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import java.io.File;
import java.io.FileOutputStream;
import java.util.List;

/**
 * Shares one file the way the sharing module under test does: a chooser around a send intent
 * that carries the read flag, a query of the chooser intent itself, and an explicit read grant
 * to every package the query returns. `--ez grant false` leaves the explicit grants out, and
 * `--ez start false` only rewrites the file.
 */
public class Main extends Activity {
  static final String TAG = "SHAREPROBE";

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    try {
      Intent args = getIntent();
      String body = args.getStringExtra("body");
      File dir = new File(getCacheDir(), "exports");
      dir.mkdirs();
      File file = new File(dir, "probe-key.txt");
      try (FileOutputStream out = new FileOutputStream(file)) {
        out.write((body == null ? "first" : body).getBytes("UTF-8"));
      }
      if (!args.getBooleanExtra("start", true)) {
        Log.i(TAG, "sender wrote " + body + " and shared nothing");
        finish();
        return;
      }
      Uri uri = Uri.parse("content://" + getPackageName() + ".files/exports/probe-key.txt");
      Intent send = new Intent(Intent.ACTION_SEND);
      send.putExtra(Intent.EXTRA_STREAM, uri);
      send.setTypeAndNormalize("text/plain");
      send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      Intent chooser = Intent.createChooser(send, "Probe share");

      PackageManager pm = getPackageManager();
      for (ResolveInfo info : pm.queryIntentActivities(send, PackageManager.MATCH_DEFAULT_ONLY)) {
        Log.i(TAG, "send query: " + info.activityInfo.packageName + "/" + info.activityInfo.name);
      }
      boolean grant = args.getBooleanExtra("grant", true);
      List<ResolveInfo> answers =
          pm.queryIntentActivities(chooser, PackageManager.MATCH_DEFAULT_ONLY);
      for (ResolveInfo info : answers) {
        String name = info.activityInfo.packageName;
        Log.i(TAG, "chooser query: " + name + "/" + info.activityInfo.name
            + (grant ? " granted" : " not granted"));
        if (grant) {
          grantUriPermission(name, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        }
      }
      Log.i(TAG, "chooser query returned " + answers.size());
      startActivityForResult(chooser, 8524);
    } catch (Exception e) {
      Log.e(TAG, "sender failed", e);
    }
  }
}
