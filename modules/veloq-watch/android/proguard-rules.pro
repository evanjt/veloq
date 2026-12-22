# Garmin Connect hands the library's Parcelables (IQDevice, IQApp, IQMessage) to this process in
# broadcasts, and they are read back by their class names. Renamed or stripped, the read throws
# and the receiver takes the app down.
-keep class com.garmin.android.connectiq.** { *; }
-keep class com.garmin.android.apps.connectmobile.connectiq.** { *; }
