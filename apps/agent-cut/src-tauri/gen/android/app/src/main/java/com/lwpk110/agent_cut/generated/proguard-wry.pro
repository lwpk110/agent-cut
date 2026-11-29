# THIS FILE IS AUTO-GENERATED. DO NOT MODIFY!!

# Copyright 2020-2023 Tauri Programme within The Commons Conservancy
# SPDX-License-Identifier: Apache-2.0
# SPDX-License-Identifier: MIT

-keep class com.lwpk110.agent_cut.* {
  native <methods>;
}

-keep class com.lwpk110.agent_cut.WryActivity {
  public <init>(...);

  void setWebView(com.lwpk110.agent_cut.RustWebView);
  java.lang.Class getAppClass(...);
  int getId();
  java.lang.String getVersion();
  int startActivity(...);
}

-keep class com.lwpk110.agent_cut.Ipc {
  public <init>(...);

  @android.webkit.JavascriptInterface public <methods>;
}

-keep class com.lwpk110.agent_cut.RustWebView {
  public <init>(...);

  void loadUrlMainThread(...);
  void loadHTMLMainThread(...);
  void evalScript(...);
  java.lang.String getCookies(java.lang.String);
  void clearAllBrowsingData();
}

-keep class com.lwpk110.agent_cut.RustWebChromeClient,com.lwpk110.agent_cut.RustWebViewClient {
  public <init>(...);
}
