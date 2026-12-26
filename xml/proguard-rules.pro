# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified
# in /usr/local/Cellar/android-sdk/24.3.3/tools/proguard/proguard-android.txt
# You can edit the include path and order by changing the proguardFiles
# directive in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# react-native-reanimated
-keep class com.swmansion.reanimated.** { *; }
-keep class com.facebook.react.turbomodule.** { *; }

# Add any project specific keep options here:

# AudioVolumeModule reflection into expo-av VideoView -> PlayerData.getAudioSessionId()
-keep class expo.modules.av.video.VideoView {
    expo.modules.av.player.PlayerData mPlayerData;
}
-keepclassmembers class expo.modules.av.player.PlayerData {
    int getAudioSessionId();
}
-keepclassmembers class * extends expo.modules.av.player.PlayerData {
    public int getAudioSessionId();
}

# CompositeTrustManager invoked via reflection from expo-av SharedCookiesDataSourceFactory
-keep class com.oriontv.network.CompositeTrustManager { *; }
-keep class com.oriontv.network.CompositeTrustManager$Companion { *; }
-keep class com.oriontv.network.** { *; }

# NativePlayer (Media3) module & view manager
-keep class com.oriontv.nativeplayer.** { *; }

# Immersive fullscreen module
-keep class com.oriontv.immersive.** { *; }
