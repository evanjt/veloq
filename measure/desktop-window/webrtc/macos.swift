// Says whether the macOS system webview gives a loopback page WebRTC: swiftc macos.swift && ./macos
import WebKit
import AppKit
class D: NSObject, WKScriptMessageHandler {
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { print(m.body); exit(0) }
}
let app = NSApplication.shared
let conf = WKWebViewConfiguration(); let d = D()
conf.userContentController.add(d, name: "out")
let v = WKWebView(frame: NSRect(x: 0, y: 0, width: 400, height: 400), configuration: conf)
v.loadHTMLString("<script>(async()=>{let r='secure '+isSecureContext+' rtc '+typeof RTCPeerConnection;try{const c=await RTCPeerConnection.generateCertificate({name:'ECDSA',namedCurve:'P-256'});const p=new RTCPeerConnection({certificates:[c]});p.createDataChannel('x');const o=await p.createOffer();await p.setLocalDescription(o);r+=' offer '+o.sdp.length+' fingerprints '+(c.getFingerprints?c.getFingerprints().length:'none')}catch(e){r+=' '+e}webkit.messageHandlers.out.postMessage(r)})()</script>", baseURL: URL(string: "http://127.0.0.1/"))
DispatchQueue.main.asyncAfter(deadline: .now() + 20) { print("no answer"); exit(1) }
app.run()
