"""Says whether the system WebKitGTK gives a loopback page WebRTC, with the setting off and on."""
import gi,sys
gi.require_version('Gtk','3.0');gi.require_version('WebKit2','4.1')
from gi.repository import Gtk,WebKit2
for on in (False,True):
    v=WebKit2.WebView(); s=v.get_settings()
    print('default',s.get_enable_webrtc()); s.set_enable_webrtc(on)
    v.connect('notify::title',lambda v,p:(print(on,v.get_title()),Gtk.main_quit()))
    v.load_html("<script>(async()=>{let r=typeof RTCPeerConnection;try{const c=await RTCPeerConnection.generateCertificate({name:'ECDSA',namedCurve:'P-256'});const p=new RTCPeerConnection({certificates:[c]});p.createDataChannel('x');const o=await p.createOffer();await p.setLocalDescription(o);r+=' offer '+o.sdp.length+' fp '+(c.getFingerprints?c.getFingerprints().length:'none')}catch(e){r+=' '+e}document.title=r})()</script>","http://127.0.0.1/")
    Gtk.main()
