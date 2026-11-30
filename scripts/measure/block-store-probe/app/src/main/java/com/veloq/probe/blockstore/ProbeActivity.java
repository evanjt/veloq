package com.veloq.probe.blockstore;

import android.app.Activity;
import android.os.Bundle;
import android.util.Log;

import com.google.android.gms.auth.blockstore.Blockstore;
import com.google.android.gms.auth.blockstore.BlockstoreClient;
import com.google.android.gms.auth.blockstore.RetrieveBytesRequest;
import com.google.android.gms.auth.blockstore.RetrieveBytesResponse;
import com.google.android.gms.auth.blockstore.StoreBytesData;
import com.google.android.gms.tasks.Tasks;

import java.nio.charset.StandardCharsets;
import java.util.Collections;

/**
 * Writes or reads one Block Store entry with cloud backup requested, and logs
 * the result under the PROBE tag. Driven by adb:
 *
 *   am start -n com.veloq.probe.blockstore/.ProbeActivity --es mode write --es value TOKEN
 *   am start -n com.veloq.probe.blockstore/.ProbeActivity --es mode read
 */
public class ProbeActivity extends Activity {

    private static final String TAG = "PROBE";
    private static final String KEY = "veloq-probe-key";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        final String mode = getIntent().getStringExtra("mode");
        final String value = getIntent().getStringExtra("value");
        new Thread(() -> run(mode, value)).start();
        finish();
    }

    private void run(String mode, String value) {
        try {
            BlockstoreClient client = Blockstore.getClient(this);
            boolean e2ee = Tasks.await(client.isEndToEndEncryptionAvailable());
            Log.i(TAG, "mode=" + mode + " e2ee=" + e2ee);

            if ("write".equals(mode)) {
                StoreBytesData data = new StoreBytesData.Builder()
                        .setKey(KEY)
                        .setBytes(value.getBytes(StandardCharsets.UTF_8))
                        .setShouldBackupToCloud(true)
                        .build();
                Integer stored = Tasks.await(client.storeBytes(data));
                Log.i(TAG, "write key=" + KEY + " stored=" + stored);
            } else if ("read".equals(mode)) {
                RetrieveBytesRequest request = new RetrieveBytesRequest.Builder()
                        .setKeys(Collections.singletonList(KEY))
                        .build();
                RetrieveBytesResponse response = Tasks.await(client.retrieveBytes(request));
                RetrieveBytesResponse.BlockstoreData entry =
                        response.getBlockstoreDataMap().get(KEY);
                if (entry == null) {
                    Log.i(TAG, "read key=" + KEY + " found=false");
                } else {
                    String read = new String(entry.getBytes(), StandardCharsets.UTF_8);
                    Log.i(TAG, "read key=" + KEY + " found=true value=" + read);
                }
            } else {
                Log.i(TAG, "unknown mode=" + mode);
            }
        } catch (Exception e) {
            Log.e(TAG, "failed mode=" + mode, e);
        }
    }
}
