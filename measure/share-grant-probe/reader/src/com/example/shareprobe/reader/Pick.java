package com.example.shareprobe.reader;

import android.app.Activity;
import android.os.Bundle;
import android.util.Log;

/** Declares the chooser action. Logs if the system ever starts it. */
public class Pick extends Activity {
  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    Log.i("SHAREPROBE", "bystander chooser activity STARTED");
    finish();
  }
}
