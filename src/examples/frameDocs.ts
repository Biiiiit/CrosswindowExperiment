// Documents for sandboxed iframes (sandbox="allow-scripts", no allow-same-origin).
// Such a frame gets an opaque origin: the browser reports it as the string "null".
const BASE = `<meta name="color-scheme" content="light dark"><style>:root{color-scheme:light dark}body{font:14px/1.5 system-ui,sans-serif;margin:0;padding:10px}button,input{font:inherit;padding:4px 10px}input{width:100%;box-sizing:border-box}label{display:block;margin:6px 0}</style>`;

export const PING_FRAME = `<!doctype html><html><head>${BASE}</head><body>
<p>I am a sandboxed frame. My own origin: <b id="o"></b></p>
<button id="b">Send "set balance to 0" to the page</button>
<script>
document.getElementById("o").textContent = location.origin;
addEventListener("message", function (e) {
  if (e.source !== parent) return;
  if (e.data && e.data.type === "ping") parent.postMessage({ type: "pong", frameOrigin: location.origin }, "*");
});
document.getElementById("b").onclick = function () { parent.postMessage({ type: "set-balance", value: 0 }, "*"); };
</script></body></html>`;

export const PAYMENT_FRAME = `<!doctype html><html><head>${BASE}</head><body>
<label>Card number<input id="n" inputmode="numeric" value="4242 4242 4242 4242"></label>
<label>Expiry<input id="e" value="12/30"></label>
<button id="pay">Pay</button>
<script>
document.getElementById("pay").onclick = function () {
  var digits = document.getElementById("n").value.replace(/\\D/g, "");
  parent.postMessage({ type: "payment-token", token: "tok_" + Math.random().toString(36).slice(2, 10), last4: digits.slice(-4) }, "*");
};
</script></body></html>`;

export const EMBED_FRAME = `<!doctype html><html><head>${BASE}<style>body.dark{background:#1f2937;color:#f3f4f6}body.light{background:#fff;color:#111}h3{margin:0 0 6px}</style></head><body>
<h3>Frequently asked questions</h3>
<p><b>Where is my order?</b> You can follow it with the link in your confirmation email.</p>
<div id="more" hidden>
<p><b>Can I change my address?</b> Yes, until the order has been packed.</p>
<p><b>How do I return an item?</b> Use the return form within 30 days.</p>
<p><b>Which payment methods do you accept?</b> Cards and bank transfer.</p>
</div>
<button id="t">Show more</button>
<script>
function report() { parent.postMessage({ type: "resize", height: Math.ceil(document.body.getBoundingClientRect().height) }, "*"); }
new ResizeObserver(report).observe(document.body);
document.getElementById("t").onclick = function () {
  var more = document.getElementById("more");
  more.hidden = !more.hidden;
  this.textContent = more.hidden ? "Show more" : "Show less";
};
addEventListener("message", function (e) {
  if (e.source !== parent) return;
  if (e.data && e.data.type === "theme") document.body.className = e.data.value === "dark" ? "dark" : "light";
});
report();
</script></body></html>`;
