/* distortion-waves 0.1.0 (WaveController, waveFront, defaultStyle, duration), from libraries.dev:
   packages/distortion-waves in the Libraries.dev repository, bundled with
   esbuild (--format=iife --global-name=__MP_WAVE --minify). Used for the
   dock's join wave (joinWave in client/mp.js).

   MIT License

   Copyright (c) 2026 Jakub Antalik

   Permission is hereby granted, free of charge, to any person obtaining a copy
   of this software and associated documentation files (the "Software"), to deal
   in the Software without restriction, including without limitation the rights
   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
   copies of the Software, and to permit persons to whom the Software is
   furnished to do so, subject to the following conditions:

   The above copyright notice and this permission notice shall be included in
   all copies or substantial portions of the Software.

   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
   SOFTWARE. */
var __MP_WAVE=(()=>{var we=Object.defineProperty;var xt=Object.getOwnPropertyDescriptor;var St=Object.getOwnPropertyNames;var Rt=Object.prototype.hasOwnProperty;var Et=(n,e)=>{for(var t in e)we(n,t,{get:e[t],enumerable:!0})},Tt=(n,e,t,i)=>{if(e&&typeof e=="object"||typeof e=="function")for(let r of St(e))!Rt.call(n,r)&&r!==t&&we(n,r,{get:()=>e[r],enumerable:!(i=xt(e,r))||i.enumerable});return n};var At=n=>Tt(we({},"__esModule",{value:!0}),n);var Dn={};Et(Dn,{WaveController:()=>ve,defaultStyle:()=>oe,duration:()=>H,waveFront:()=>ee});var G={colorful:{colors:[[255,201,21],[126,196,255],[180,40,230],[235,100,160],[255,176,122],[154,160,255],[127,217,238]],ahead:[255,122,182],behind:[90,190,255]},green:{colors:[[53,186,0],[140,235,90],[0,196,110],[190,250,130],[40,160,60],[110,225,160],[90,210,40]],ahead:[196,255,120],behind:[0,150,70]},ocean:{colors:[[40,120,255],[90,200,255],[20,80,200],[120,230,240],[60,150,255],[150,180,255],[0,180,220]],ahead:[150,230,255],behind:[30,70,220]},sunset:{colors:[[255,140,60],[255,90,120],[255,200,80],[240,70,90],[255,170,120],[220,90,200],[255,120,80]],ahead:[255,220,120],behind:[200,60,160]},mono:{colors:[[240,240,245],[200,205,215],[255,255,255],[170,175,190],[225,228,235],[190,195,205],[245,245,250]],ahead:[255,255,255],behind:[160,165,180]}},V=(n,e,t)=>[n[0]+(e[0]-n[0])*t,n[1]+(e[1]-n[1])*t,n[2]+(e[2]-n[2])*t];function $e(n){return{colors:[n,V(n,[255,255,255],.25),n,V(n,[0,0,0],.15)],ahead:V(n,[255,255,255],.45),behind:V(n,[0,0,0],.3)}}var ze={colorful:{colors:[[255,186,0],[70,160,255],[180,40,230],[235,90,150],[255,140,80],[120,110,255],[40,190,220]],ahead:[235,90,150],behind:[70,160,255]},green:{colors:[[53,186,0],[40,160,60],[0,196,110],[90,210,40],[0,150,70],[60,200,120],[70,180,20]],ahead:[53,186,0],behind:[0,150,70]},ocean:{colors:[[40,120,255],[20,80,200],[60,150,255],[0,140,220],[30,70,220],[90,130,255],[0,160,230]],ahead:[60,150,255],behind:[30,70,220]},sunset:{colors:[[255,140,60],[255,90,120],[240,150,40],[240,70,90],[255,120,80],[220,90,200],[235,100,60]],ahead:[255,140,60],behind:[200,60,160]},mono:{colors:[[150,154,162],[120,124,134],[175,178,186],[105,109,118],[140,144,152],[165,168,176],[128,132,140]],ahead:[175,178,186],behind:[100,104,112]}};function Oe(n){return{colors:[n,V(n,[255,255,255],.1),n,V(n,[0,0,0],.15)],ahead:n,behind:V(n,[0,0,0],.3)}}function kt(n){for(let e in G)if(G[e]===n)return ze[e];return n}var J={colour:.6,blur:.35,trail:.5};function Ne(n){let e={...n};return e.strength*=J.colour,e.rimStrength*=J.colour,e.hairlineOpacity*=J.colour,e.gatherGlow*=J.colour,e.blur*=J.blur,e.blurBehind*=J.trail,(n.palette===G.mono||n.palette===ze.mono)&&(e.hairlineOpacity=0),e.palette=kt(n.palette),e}function Ue(n){let e=parseInt(n.replace("#",""),16);return[e>>16&255,e>>8&255,e&255]}function oe(n){let e={type:n,anticipation:.5,travel:2.28,launchGap:0,linger:-.35,rimFade:3.03,returnSpeed:1.45,pull:24,inhale:56,gatherGlow:.33,gatherDots:1,amplitude:34,lensWidth:150,aberration:.78,swell:22,blur:18,blurAhead:90,blurBehind:240,lead:130,tail:300,strength:.92,rimWidth:14,rimUnevenness:1,rimStrength:.82,rimSoftness:343,cornerRadius:62,rimPulse:.6,hairlineWidth:1.5,hairlineOpacity:.9,hairlineWhite:.95,hairlineLinger:.47,hairlineFade:3,orientation:.5,particleCount:64,particleSize:1.8,particleReach:150,particleFlight:30,particleGap:24,particleLife:2.19,particleSpread:1,palette:G.colorful};return n!=="center"?e:{...e,anticipation:.25,travel:3.43,rimFade:2.51,hairlineLinger:.96,strength:.6,rimStrength:.6,aberration:0,gatherGlow:0,gatherDots:0,particleCount:89,particleLife:3.93,particleSpread:.64,palette:G.green,cornerRadius:48,pull:14.4,inhale:33.6,amplitude:20.4,lensWidth:90,swell:13.2,blur:10.8,blurAhead:54,blurBehind:144,lead:78,tail:180,rimSoftness:205.8,particleReach:90,particleFlight:18,particleGap:11}}function H(n){return n.anticipation+Math.max(n.travel*.6,n.linger+n.rimFade,n.linger+n.hairlineLinger+n.hairlineFade,n.particleLife)}function ae(n,e,t,i){let r=(a,o,l)=>{let s=1-a;return 3*s*s*a*o+3*s*a*a*l+a*a*a};return a=>{if(a<=0)return 0;if(a>=1)return 1;let o=0,l=1;for(let s=0;s<24;s++){let c=(o+l)/2;r(c,n,t)<a?o=c:l=c}return r((o+l)/2,e,i)}}var Ge=ae(.22,1,.36,1),se=[.22,1,.36,1],Be=Ge;function Mt(n){let e=n.easeX1??.22,t=n.easeY1??1,i=n.easeX2??.36,r=n.easeY2??1;return e===.22&&t===1&&i===.36&&r===1?Ge:((e!==se[0]||t!==se[1]||i!==se[2]||r!==se[3])&&(se=[e,t,i,r],Be=ae(Math.min(Math.max(e,0),1),t,Math.min(Math.max(i,0),1),r)),Be)}var _e=ae(.42,0,.58,1),M=(n,e,t)=>{let i=Math.min(Math.max((t-n)/(e-n),0),1);return i*i*(3-2*i)};function fe(){return{ox:0,oy:0,tilt:0,spine:0,radius:0,moved:0,squash:1,time:0,energy:0,swell:0,width:0,height:0,gravity:0,glow:0,clearRadius:0,hairClearRadius:0,rim:0,sparkle:0,flying:0,launched:!1,hasCleared:!1,ring:!1,sideways:!1,hold:0}}var xe=60,Lt=1.4,Ft=.22,Pt=.5,Ct=100,It=.45,Wt=.2,Dt=.55;function ee(n,e,t,i,r,a,o){let l=H(r),s=Math.min(Math.max(n,0),1)*l,c=s-r.anticipation,h=M(0,Math.max(r.anticipation,.001),s),u=Math.min(Math.max(c/r.travel,0),1),f=Mt(r)(u),d=r.type==="center",v=r.type==="horizontal",w=d?1:Lt,y=e.x+e.w/2,p=e.y+e.h/2,R=Math.min(e.w,e.h)/2,x=v?e.h:e.w,m=d?0:Math.max(0,x/2-R),S=v?Math.PI/2:0,L=Math.cos(S),C=Math.sin(S),F=0;if(!d&&a){let X=v?a.y-p:a.x-y;F=Math.min(Math.max(X/Math.max(x/2,1),-1),1)}let P=F*x/2*r.orientation,B=F*r.orientation*It,D=S+B,_=M(0,.45,f),g=Math.cos(D),b=Math.sin(D),E=0;for(let X=0;X<4;X++){let re=(X&1?t:0)-y-P*L,De=(X&2?i:0)-p-P*C;E=Math.max(E,Math.hypot((g*re+b*De)*w,-b*re+g*De))}let W=E+(r.swell+xe)*w,A=1-M(Wt,Dt,u),k=R+Math.max(r.launchGap,0),I=c<0?k+r.inhale*(1-h):k+(W+Ct-k)*f,O=Math.min(Pt*Math.max(r.gatherGlow,0),1),$=R-r.rimSoftness,ie=E+(r.rimSoftness+r.swell)*w,T=o??fe(),Q=M(0,.1,f);return T.ox=y+P*Q*L,T.oy=p+P*Q*C,T.tilt=S+B*Q,T.spine=m*(1-_),T.radius=I,T.moved=f,T.squash=1+(w-1)*M(0,.5,f),T.time=s,T.energy=M(0,.05,u)*A,T.swell=r.swell*M(0,.3,f),T.width=t,T.height=i,T.gravity=r.pull*h*(1-M(0,Ft,c)),T.glow=c<0?O*h:(O+(1-O)*M(0,.07,u))*A,T.clearRadius=$+(ie-$)*_e((c-r.linger)/Math.max(r.rimFade,.01)),T.hairClearRadius=$+(ie-$)*_e((c-r.linger-r.hairlineLinger)/Math.max(r.hairlineFade,.01)),T.rim=r.rimStrength*M(0,.1,u)*(1-M(.9,1,s/l)),T.sparkle=M(0,Math.max(r.anticipation,.001)*.35,s),T.flying=Math.max(c,0),T.launched=c>0,T.hasCleared=I>W,T.ring=d,T.sideways=v,T.hold=d?R:0,T}var j=7,Bt=new Float32Array(j*3),ye=(n,e,t)=>{let i=Math.sin(n*e+t)*43758.5453;return i-Math.floor(i)};function Se(n,e,t,i,r){let a=Math.max(e/2-i,0),o=Math.max(t/2-i,0),l=4*(a+o+.5*Math.PI*i),s=Bt;for(let c=0;c<j;c++){let h=ye(c,12.9898,1.3),u=ye(c,78.233,4.1),f=ye(c,39.425,2.7),d=l*(c+.35*h)/j+n*(-22+44*u)*(1+2*r),v=l/j*(.2+.25*f),w=(.25+.3*r)*Math.sin(n*(1.1+1.2*h)*(1+r)+c*2.4);s[c*3]=d,s[c*3+1]=v,s[c*3+2]=(.2+2.6*u)*(1+w)}return s}var _t=.22,$t=.3,he=(n,e,t)=>{let i=Math.sin(n*12.9898+e*78.233+t*37.719)*43758.5453;return i-Math.floor(i)};function He(n){let e=[];for(let t=0;t<Math.round(n.particleCount);t++){let i=t+1,r=o=>i*o%1,a=r(.5497004779);e.push({index:i,column:(r(.7548776662)*2-1)*.92,heading:r(.7548776662)*2*Math.PI,pace:.35+.72*Math.sqrt(r(.8191725134)),drift:15+50*r(.6710436067),sway:3+11*r(.4142135624),swayRate:2.5+3.5*r(.7320508076),twinkleRate:8+12*r(.2360679775),phase:r(.6180339887)*2*Math.PI,life:n.particleLife*(.4+.6*r(.6457513111)),size:n.particleSize*(.55+.45*a*a),brightness:.3+.7*r(.6055512755),hop:.16+.14*r(.1231056256),hopOffset:r(.472135955)})}return e}function qe(n,e,t,i,r={x:0,y:0,a:0}){let a=.5+.5*Math.sin(e.time*n.twinkleRate+n.phase),o=n.brightness*(.7+.3*a),l=Math.min(Math.max(i.particleSpread,0),1),s=t.x+t.w/2,c=t.y+t.h/2;if(!e.launched){let x=e.time/n.hop+n.hopOffset,m=Math.floor(x),S=x-m,L=M(0,.25,S)*(1-M(.55,1,S)),C=1-M(i.anticipation*.75,i.anticipation,e.time),F=e.sparkle*L*C*o*i.gatherDots;if(e.ring){let T=he(n.index,m,1)*2*Math.PI,Q=Math.min(t.w,t.h)/2+i.particleGap+i.particleFlight,re=Q+Math.max(i.particleReach-Q,0)*he(n.index,m,2)-i.particleFlight*S*S;return r.x=s+Math.cos(T)*re,r.y=c+Math.sin(T)*re,r.a=F,r}let P=(e.sideways?t.h:t.w)/2,B=(e.sideways?t.w:t.h)/2,D=(he(n.index,m,1)*2-1)*(P+24),_=i.particleGap+i.particleFlight,g=_+Math.max(i.particleReach-_,0)*he(n.index,m,2),b=Math.min(t.w,t.h)/2,E=B+g,W=Math.min(Math.max(D,-P+b),P-b),A=e.sideways?s+E:s+D,k=e.sideways?c+D:c-E,I=(e.sideways?s+B:s+W)-A,O=(e.sideways?c+W:c-B)-k,$=Math.max(Math.hypot(I,O),1),ie=i.particleFlight*S*S;return r.x=A+I/$*ie,r.y=k+O/$*ie,r.a=F,r}let u=(1-M(n.life*.55,n.life,e.flying))*o,f=n.sway*Math.sin(n.swayRate*e.flying+n.phase)*Math.min(e.flying/.25,1);if(e.ring){let x=Math.min(t.w,t.h)/2,m=x+((e.radius-x)*n.pace+n.drift*e.flying)*l,S=Math.cos(n.heading),L=Math.sin(n.heading);return r.x=e.ox+S*m-L*f,r.y=e.oy+L*m+S*f,r.a=u,r}let d=Math.min(t.w,t.h)/2,v=1+_t*e.moved*n.pace*l,w=n.column*(e.sideways?t.h:t.w)/2*v+f,y=(d+(e.radius-d)*n.pace*l)*(1-$t*n.column*n.column)+n.drift*e.flying*l,p=Math.cos(e.tilt),R=Math.sin(e.tilt);return r.x=e.ox+p*w+R*y,r.y=e.oy+R*w-p*y,r.a=u,r}function de(n){let e=s=>{let c=s/255;return c<=.04045?c/12.92:Math.pow((c+.055)/1.055,2.4)},[t,i,r]=[e(n[0]),e(n[1]),e(n[2])],a=Math.cbrt(.4122214708*t+.5363325363*i+.0514459929*r),o=Math.cbrt(.2119034982*t+.6806995451*i+.1073969566*r),l=Math.cbrt(.0883024619*t+.2817188376*i+.6299787005*r);return[.2104542553*a+.793617785*o-.0040720468*l,1.9779984951*a-2.428592205*o+.4505937099*l,.0259040371*a+.7827717662*o-.808675766*l]}var Re=`#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`,zt=`#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uStep;
uniform float uSigma;
out vec4 outColor;
void main() {
  float r = ceil(uSigma * 3.0);
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (float i = -48.0; i <= 48.0; i += 1.0) {
    if (abs(i) > r) continue;
    float w = exp(-0.5 * i * i / (uSigma * uSigma));
    acc += texture(uTex, vUv + uStep * i) * w;
    wsum += w;
  }
  outColor = acc / wsum;
}`,Ot=`#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uLod;
out vec4 outColor;
void main() { outColor = textureLod(uTex, vUv, uLod); }`,Nt=`#version 300 es
precision highp float;
uniform vec2 uSize;
uniform vec2 uPx;
uniform float uF[19];
uniform sampler2D uC0;
uniform sampler2D uC1;
uniform sampler2D uC2;
uniform sampler2D uR0;
uniform sampler2D uR1;
uniform sampler2D uR2;
uniform int uContent;
uniform int uRevealed;
uniform int uLens;
uniform int uLive;
uniform int uSame;
uniform int uRound;
uniform float uFloor;
uniform float uAmplitude;
uniform float uLensWidth;
uniform float uAberration;
uniform float uBlur;
uniform float uBlurAhead;
uniform float uBlurBehind;
uniform float uNear;
uniform vec3 uPal[9];
uniform int uPalCount;
uniform vec3 uAhead;
uniform vec3 uBehind;
uniform float uLead;
uniform float uTail;
uniform float uStrength;
uniform float uRimWidth;
uniform float uRimSoftness;
uniform float uCorner;
uniform float uUneven;
uniform float uPulse;
uniform float uHairW;
uniform float uHairO;
uniform float uHairWhite;
uniform float uLight;
uniform vec3 uLumps[${j}];
out vec4 outColor;

const float coverZone = ${xe.toFixed(1)};
const float PI = 3.14159265;

struct Field { float d; vec2 n; vec2 q; vec2 raw; float g; };

float heldAt(vec2 p) {
  if (uF[16] <= 0.0) return 1.0;
  return smoothstep(uF[16] * 0.9, uF[16] * 1.8, length(p - vec2(uF[0], uF[1])));
}

Field fieldAt(vec2 p) {
  vec2 raw = p - vec2(uF[0], uF[1]);
  float cs = cos(uF[14]), sn = sin(uF[14]);
  vec2 q = vec2(cs * raw.x + sn * raw.y, -sn * raw.x + cs * raw.y);
  float spine = uF[2], radius = uF[3], squash = uF[4], time = uF[5], swell = uF[7];
  float mx = q.x * squash;
  vec2 v = vec2(max(abs(mx) - spine, 0.0), q.y);
  float l = max(length(v), 1e-3);
  vec2 grad = vec2(v.x * sign(q.x) * squash, v.y) / l;
  float g = max(length(grad), 1e-3);
  float bend;
  if (uF[15] > 0.5) {
    float a = atan(q.y, q.x);
    bend = 0.62 * sin(2.0 * a + time * 1.1) + 0.38 * sin(3.0 * a - time * 1.5 + 1.7);
  } else {
    float s = mx * 0.0058;
    bend = 0.62 * sin(s + time * 1.1) + 0.38 * sin(s * 2.1 - time * 1.5 + 1.7);
  }
  vec2 n = grad / g;
  Field o;
  o.d = (l - radius) / g + swell * bend;
  o.n = vec2(cs * n.x - sn * n.y, sn * n.x + cs * n.y);
  o.q = q;
  o.raw = raw;
  o.g = g;
  return o;
}

/* The progressive blur, as the stacked blurred copies: near over sharp, far
   over that, each taking over where the last ends.

   Every read names its level. These calls sit inside branches that differ
   from one pixel to the next, where the derivatives a plain texture() picks
   its mip level from are undefined: along each branch's boundary it would
   read a far smaller level, and draw the boundary as a thin dotted line. */
vec3 side(sampler2D a, sampler2D b, sampler2D c, vec2 s, float tn, float tf) {
  vec2 uv = clamp(s, vec2(0.5), uSize - 0.5) / uSize;
  vec3 col = textureLod(a, uv, 0.0).rgb;
  if (tn > 0.0) col = mix(col, textureLod(b, uv, 0.0).rgb, tn);
  if (tf > 0.0) col = mix(col, textureLod(c, uv, 0.0).rgb, tf);
  return col;
}

const vec3 spectrum[5] = vec3[5](
  vec3(0.571, 0.0, 0.0), vec3(0.343, 0.206, 0.0), vec3(0.086, 0.588, 0.086), vec3(0.0, 0.206, 0.343), vec3(0.0, 0.0, 0.571)
);

vec3 lensed(int which, vec2 s, vec2 split, float tn, float tf) {
  if (dot(split, split) < 0.0625) {
    return which == 0 ? side(uC0, uC1, uC2, s, tn, tf) : side(uR0, uR1, uR2, s, tn, tf);
  }
  vec3 o = vec3(0.0);
  for (int i = 0; i < 5; i++) {
    float along = float(i) / 4.0 * 2.0 - 1.0;
    vec3 c = which == 0 ? side(uC0, uC1, uC2, s + split * along, tn, tf) : side(uR0, uR1, uR2, s + split * along, tn, tf);
    o += c * spectrum[i];
  }
  return o;
}

float continuousRectSDF(vec2 p, vec2 halfSize, float radius) {
  float a = min(radius * 1.528665, min(halfSize.x, halfSize.y));
  vec2 q = abs(p) - (halfSize - a);
  if (q.x <= 0.0 || q.y <= 0.0) return max(abs(p.x) - halfSize.x, abs(p.y) - halfSize.y);
  const float n = 3.26;
  vec2 u = q / a;
  float norm = pow(pow(u.x, n) + pow(u.y, n), 1.0 / n);
  vec2 gg = pow(u / max(norm, 1e-4), vec2(n - 1.0));
  return (norm - 1.0) * a / max(length(gg), 1e-3);
}

/* The area's edge: the continuous corners of an iOS screen, or the circular
   ones CSS draws. */
float edgeSDF(vec2 p, vec2 halfSize, float radius) {
  if (uRound == 0) return continuousRectSDF(p, halfSize, radius);
  float r = min(radius, min(halfSize.x, halfSize.y));
  vec2 q = abs(p) - (halfSize - r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec2 perimeterAt(vec2 p, vec2 halfSize, float r) {
  float ex = max(halfSize.x - r, 0.0);
  float ey = max(halfSize.y - r, 0.0);
  float arc = 0.5 * PI * r;
  float P = 4.0 * (ex + ey + arc);
  float ax = abs(p.x), ay = abs(p.y);
  if (ax > ex && ay > ey) {
    vec2 v = p - vec2(sign(p.x) * ex, sign(p.y) * ey);
    float a, base;
    if (p.x >= 0.0 && p.y < 0.0) { a = atan(v.x, -v.y); base = ex; }
    else if (p.x >= 0.0) { a = atan(v.y, v.x); base = ex + arc + 2.0 * ey; }
    else if (p.y >= 0.0) { a = atan(-v.x, v.y); base = 3.0 * ex + 2.0 * arc + 2.0 * ey; }
    else { a = atan(-v.y, -v.x); base = 3.0 * ex + 3.0 * arc + 4.0 * ey; }
    return vec2(base + r * clamp(a, 0.0, 0.5 * PI), P);
  }
  bool sideHit = ax > ex ? true : (ay > ey ? false : (halfSize.x - ax) < (halfSize.y - ay));
  if (sideHit) return vec2(p.x >= 0.0 ? ex + arc + (p.y + ey) : 3.0 * ex + 3.0 * arc + 2.0 * ey + (ey - p.y), P);
  return vec2(p.y < 0.0 ? (p.x >= 0.0 ? p.x : P + p.x) : ex + 2.0 * arc + 2.0 * ey + (ex - p.x), P);
}

float rimThickness(float s, float P) {
  float t = 0.08;
  for (int i = 0; i < ${j}; i++) {
    float ds = s - uLumps[i].x;
    ds -= P * floor(ds / P + 0.5);
    float k = ds / uLumps[i].y;
    t += uLumps[i].z * exp(-k * k);
  }
  return t / 1.0498;
}

float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) - 0.5; }

vec3 paletteAt(float u) {
  float x = fract(u) * float(uPalCount);
  int i = min(int(x), uPalCount - 1);
  int j = i + 1 == uPalCount ? 0 : i + 1;
  float m = fract(x);
  m = m * m * (3.0 - 2.0 * m);
  return mix(uPal[i], uPal[j], m);
}

vec3 oklabToSRGB(vec3 c) {
  float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  l = l * l * l; m = m * m * m; s = s * s * s;
  vec3 lin = clamp(vec3(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  ), 0.0, 1.0);
  return mix(12.92 * lin, 1.055 * pow(lin, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), lin));
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uPx.y - gl_FragCoord.y) * (uSize.x / uPx.x);

  if (uLive == 0) {
    outColor = vec4(uRevealed == 1 ? textureLod(uR0, p / uSize, 0.0).rgb : textureLod(uC0, p / uSize, 0.0).rgb, 1.0);
    return;
  }

  Field w = fieldAt(p);
  float energy = uF[6], gravity = uF[10];
  float held = heldAt(p);

  // \u2500\u2500\u2500 The two screens, through the swell (waveLens) \u2500\u2500\u2500
  vec2 s = p;
  vec2 split = vec2(0.0);
  if (uLens == 1) {
    float u = w.d / (uLensWidth * (w.d > 0.0 ? 0.85 : 1.5));
    float lift = exp(-u * u);
    float r = max(length(w.raw), 1.0);
    vec2 swollen = w.n * energy * uAmplitude * lift * held;
    vec2 inward = w.raw / r;
    s = p - swollen + inward * gravity * exp(-r / 900.0) * held;
    split = (swollen - inward * gravity * exp(-r / 240.0) * held) * uAberration;
  }
  // The progressive blur, read where the pixel is (waveBlurMask).
  float bu = w.d / (w.d > 0.0 ? uBlurAhead : uBlurBehind);
  float radius = energy * uBlur * exp(-bu * bu) * held;
  float tn = clamp(radius / max(uNear, 1e-3), 0.0, 1.0);
  tn = tn * tn * (3.0 - 2.0 * tn);
  float tf = clamp((radius - uNear) / max(uBlur - uNear, 1e-3), 0.0, 1.0);
  tf = tf * tf * (3.0 - 2.0 * tf);

  float cover = 1.0;
  if (uContent == 1 && uF[17] > 0.5) cover = smoothstep(-coverZone, coverZone, w.d);
  if (uContent == 0) cover = 0.0;

  // How much of this pixel the canvas owns. All of it when opaque; over a
  // page, only what the wave changes: where the lens moves, splits or blurs
  // the screen, and where the revealed screen has taken over from the
  // content the page is still showing. Each reaches 1 well before its
  // effect can be seen, so the hand-over to the page has no seam.
  float own = uFloor;
  if (own < 1.0) {
    float moved = max(smoothstep(0.03, 0.4, length(s - p)), smoothstep(0.03, 0.4, length(split)));
    own = max(own, max(moved, smoothstep(0.0, 0.6, radius)));
    if (uSame == 0 && uContent == 1) own = max(own, 1.0 - smoothstep(0.9, 1.0, cover));
  }

  vec3 col = vec3(0.0);
  if (own > 0.0) {
    if (uSame == 1) {
      col = lensed(0, s, split, tn, tf);
    } else {
      bool showRevealed = uRevealed == 1 && w.d <= coverZone + 6.0 && cover < 1.0;
      if (showRevealed) col = lensed(1, s, split, tn, tf);
      if (cover > 0.0) col = mix(col, lensed(0, s, split, tn, tf), cover);
    }
  }

  // \u2500\u2500\u2500 The colour (waveBand) \u2500\u2500\u2500
  float d = w.d, time = uF[5], glow = uF[11], rim = uF[13];
  vec2 c = p - uSize * 0.5;
  float inset = max(-edgeSDF(c, uSize * 0.5, uCorner), 0.0);
  bool nearEdge = rim > 0.0 && inset < max(uRimWidth * 2.2 * (1.0 + 1.9 * uUneven), uHairW * 0.5 + 0.75);
  if (glow <= 0.0 && !nearEdge) {
    outColor = vec4((col + dither(gl_FragCoord.xy) / 255.0) * own, own);
    return;
  }
  bool ring = uF[15] > 0.5;
  float turn = atan(w.q.y, w.q.x);
  float along = w.q.x * 0.0068;
  float lobes = ring
    ? 0.5 + 0.5 * sin(2.0 * turn + time * 1.4) * cos(turn - time * 0.7 + 1.2)
    : 0.5 + 0.5 * sin(along * 1.3 + time * 1.4) * cos(along * 0.6 - time * 0.7 + 1.2);
  float bandA = 0.0;
  if (glow > 0.0 && d < uLead) {
    if (d >= 0.0) {
      float k = 1.0 - d / uLead;
      bandA = k * k * k * (k * (k * 6.0 - 15.0) + 10.0);
    } else {
      bandA = pow(1.0 - clamp(-d / (uTail * mix(0.6, 1.3, lobes)), 0.0, 1.0), 2.3);
    }
    bandA *= glow * uStrength * mix(0.6, 1.0, exp(-inset / 140.0)) * held;
  }
  float aroundA = atan(c.y / uSize.y, c.x / uSize.x);
  float rimA = 0.0;
  float hairA = 0.0;
  float shimmer = 0.5;
  if (nearEdge) {
    vec2 edge = perimeterAt(c, uSize * 0.5, uCorner);
    float thickness = 1.0;
    if (uUneven > 0.0) thickness = max(1.0 + (rimThickness(edge.x, edge.y) - 1.0) * uUneven, 0.04);
    float hk = inset / (uRimWidth * thickness);
    float hug = exp(-hk * hk);
    float reached = 1.0 - smoothstep(-uLead * 0.7, uLead * 0.5, d);
    float kept = smoothstep(-uRimSoftness, uRimSoftness, d + (uF[3] - uF[12]) / w.g);
    shimmer = 0.5 + 0.5 * sin(time * 3.4 - edge.x / edge.y * 4.0 * PI);
    rimA = hug * reached * kept * rim * mix(1.0, 0.7 + 0.3 * shimmer, uPulse);
    if (uHairW > 0.0) {
      float line = 1.0 - smoothstep(uHairW * 0.5, uHairW * 0.5 + 0.75, inset);
      float hairKept = smoothstep(-uRimSoftness, uRimSoftness, d + (uF[3] - uF[18]) / w.g);
      hairA = line * reached * hairKept * rim * uHairO
        * mix(0.5, 1.0, smoothstep(0.1, 1.5, thickness))
        * mix(1.0, 0.55 + 0.45 * shimmer, uPulse);
    }
  }
  float a = 1.0 - (1.0 - bandA) * (1.0 - rimA);
  float total = 1.0 - (1.0 - a) * (1.0 - hairA);
  if (total <= 0.0005) {
    outColor = vec4((col + dither(gl_FragCoord.xy) / 255.0) * own, own);
    return;
  }
  float flow = 0.62 + (ring ? turn / (2.0 * PI) : along * 0.2) + time * 0.13 + d * 0.0015 + (ring ? 0.0 : 0.05 * sin(w.q.y * 0.009 + time));
  vec3 lab = paletteAt(flow);
  lab = mix(lab, uAhead, 0.5 * exp(-pow((d - 30.0) / 50.0, 2.0)));
  lab = mix(lab, uBehind, 0.5 * exp(-pow((d + 84.0) / 72.0, 2.0)));
  lab.yz *= 1.22;
  // the near-white core just behind the front: a glow on a dark screen, a milky ring on a light one
  lab = mix(lab, vec3(0.99, 0.0, 0.0), 0.7 * (1.0 - uLight) * exp(-pow((d + 8.0) / 26.0, 2.0)));
  vec3 rimLab = paletteAt(aroundA / (2.0 * PI) + time * (0.12 + 0.25 * uPulse) + inset * 0.0012);
  rimLab.yz *= 1.1;
  lab = mix(lab, rimLab, rimA / (rimA + bandA + 1e-4));
  vec3 rgb = oklabToSRGB(lab);
  if (hairA > 0.0) {
    // the edge line leans to white on a dark surface, to near-black on a light one
    vec3 hair = mix(oklabToSRGB(rimLab), mix(vec3(1.0), vec3(0.05), uLight), uHairWhite * (0.5 + 0.5 * shimmer));
    rgb = (rgb * a * (1.0 - hairA) + hair * hairA) / total;
  }
  float noise = dither(gl_FragCoord.xy) * 2.0 / 255.0;
  // The colour over the screens, as the band view over the transition \u2014
  // premultiplied, so it lies as well over the page where the canvas is clear.
  float over = clamp(total + noise, 0.0, 1.0);
  outColor = vec4(col * own * (1.0 - over) + clamp(rgb + noise, 0.0, 1.0) * over, 1.0 - (1.0 - own) * (1.0 - over));
}`,Ut=`#version 300 es
in vec3 aDot;
uniform vec2 uSize;
uniform float uPoint;
out float vA;
void main() {
  vec2 clip = vec2(aDot.x / uSize.x * 2.0 - 1.0, 1.0 - aDot.y / uSize.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
  gl_PointSize = uPoint;
  vA = aDot.z;
}`,Gt=`#version 300 es
precision highp float;
in float vA;
uniform float uScale;
uniform float uPoint;
uniform float uLight;
out vec4 outColor;
void main() {
  float a = fract(vA);
  float size = floor(vA) / 10.0;
  float r = length(gl_PointCoord - 0.5) * uPoint;
  float edge = size * uScale * 0.5;
  float cov = clamp(edge - r + 0.5, 0.0, 1.0);
  // white particles on a dark surface, near-black on a light one
  outColor = vec4(mix(vec3(1.0), vec3(0.05), uLight) * a * cov, a * cov);
}`;function Xe(n,e,t){let i=n.createShader(e);if(n.shaderSource(i,t),n.compileShader(i),!n.getShaderParameter(i,n.COMPILE_STATUS))throw new Error(`${e===n.VERTEX_SHADER?"vertex":"fragment"} shader: ${n.isContextLost()?"context lost":n.getShaderInfoLog(i)}`);return i}function me(n,e,t){let i=n.createProgram();if(n.attachShader(i,Xe(n,n.VERTEX_SHADER,e)),n.attachShader(i,Xe(n,n.FRAGMENT_SHADER,t)),n.bindAttribLocation(i,0,"aPos"),n.bindAttribLocation(i,0,"aDot"),n.linkProgram(i),!n.getProgramParameter(i,n.LINK_STATUS))throw new Error(n.getProgramInfoLog(i)||"link");let r=new Map;return{p:i,loc:o=>(r.has(o)||r.set(o,n.getUniformLocation(i,o)),r.get(o))}}var Ht=["uC0","uC1","uC2","uR0","uR1","uR2"],Y=7;function Ve(n){let e=n;return{w:e.naturalWidth||e.videoWidth||e.displayWidth||e.width||1,h:e.naturalHeight||e.videoHeight||e.displayHeight||e.height||1}}var le=class{constructor(e,t={}){this.canvas=e;this.screens={content:null,revealed:null};this.blank=null;this.sizePt={w:1,h:1};this.farBlur=-1;this.field=new Float32Array(19);this.dotsSize=0;this.pal=new Float32Array(27);this.palKey=null;this.ahead=new Float32Array(3);this.behind=new Float32Array(3);this.scratches=new Map;this.alpha=!!t.alpha;let i=e.getContext("webgl2",{antialias:!1,premultipliedAlpha:!0,alpha:this.alpha,depth:!1,stencil:!1,preserveDrawingBuffer:!1});if(this.ok=!!i,this.gl=i,!i){this.quad=this.dots=null,this.main=this.blur=this.copy=this.dot=null;return}this.main=me(i,Re,Nt),this.blur=me(i,Re,zt),this.copy=me(i,Re,Ot),this.dot=me(i,Ut,Gt),this.quad=i.createBuffer(),i.bindBuffer(i.ARRAY_BUFFER,this.quad),i.bufferData(i.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),i.STATIC_DRAW),this.dots=i.createBuffer()}get lost(){return!this.ok||this.gl.isContextLost()}get maxTextureSize(){return this.ok?this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE):0}has(e){return!!this.screens[e]}texture(e,t,i,r=!1){let a=this.gl,o=a.createTexture();return a.bindTexture(a.TEXTURE_2D,o),a.pixelStorei(a.UNPACK_PREMULTIPLY_ALPHA_WEBGL,!1),i?a.texImage2D(a.TEXTURE_2D,0,a.RGBA,a.RGBA,a.UNSIGNED_BYTE,i):a.texImage2D(a.TEXTURE_2D,0,a.RGBA,e,t,0,a.RGBA,a.UNSIGNED_BYTE,null),a.texParameteri(a.TEXTURE_2D,a.TEXTURE_MIN_FILTER,r?a.LINEAR_MIPMAP_LINEAR:a.LINEAR),a.texParameteri(a.TEXTURE_2D,a.TEXTURE_MAG_FILTER,a.LINEAR),a.texParameteri(a.TEXTURE_2D,a.TEXTURE_WRAP_S,a.CLAMP_TO_EDGE),a.texParameteri(a.TEXTURE_2D,a.TEXTURE_WRAP_T,a.CLAMP_TO_EDGE),r&&a.generateMipmap(a.TEXTURE_2D),o}target(e,t){let i=this.gl,r=this.texture(e,t),a=i.createFramebuffer();return i.bindFramebuffer(i.FRAMEBUFFER,a),i.framebufferTexture2D(i.FRAMEBUFFER,i.COLOR_ATTACHMENT0,i.TEXTURE_2D,r,0),{tex:r,fb:a,w:e,h:t}}drop(e){e&&(this.gl.deleteTexture(e.tex),this.gl.deleteFramebuffer(e.fb))}quadDraw(e){let t=this.gl;t.useProgram(e.p),t.bindBuffer(t.ARRAY_BUFFER,this.quad),t.enableVertexAttribArray(0),t.vertexAttribPointer(0,2,t.FLOAT,!1,0,0),t.drawArrays(t.TRIANGLE_STRIP,0,4)}blurred(e,t,i,r,a){let o=this.gl,l=t/this.sizePt.w,s=r*l,c=Math.max(1,Math.round(s/5)),h=Math.max(1,Math.round(t/c)),u=Math.max(1,Math.round(i/c)),f=a;(!f||f.w!==h||f.h!==u)&&(this.drop(f),f=this.target(h,u));let d=this.scratch(h,u);o.viewport(0,0,h,u),o.bindFramebuffer(o.FRAMEBUFFER,f.fb),o.activeTexture(o.TEXTURE0),o.bindTexture(o.TEXTURE_2D,e),o.useProgram(this.copy.p),o.uniform1i(this.copy.loc("uTex"),0),o.uniform1f(this.copy.loc("uLod"),Math.log2(c)),this.quadDraw(this.copy);let v=s/c;return o.useProgram(this.blur.p),o.uniform1i(this.blur.loc("uTex"),0),o.uniform1f(this.blur.loc("uSigma"),Math.max(v,.01)),o.bindFramebuffer(o.FRAMEBUFFER,d.fb),o.bindTexture(o.TEXTURE_2D,f.tex),o.uniform2f(this.blur.loc("uStep"),1/h,0),this.quadDraw(this.blur),o.bindFramebuffer(o.FRAMEBUFFER,f.fb),o.bindTexture(o.TEXTURE_2D,d.tex),o.uniform2f(this.blur.loc("uStep"),0,1/u),this.quadDraw(this.blur),o.bindFramebuffer(o.FRAMEBUFFER,null),f}scratch(e,t){let i=`${e}x${t}`,r=this.scratches.get(i);return r||(r=this.target(e,t),this.scratches.set(i,r)),r}setScreen(e,t,i,r,a="content"){if(!this.ok)return;let o=this.gl,{w:l,h:s}=Ve(e);this.sizePt.w=t,this.sizePt.h=i;let c=this.screens[a];c&&(c.w!==l||c.h!==s)&&(this.dropScreen(c),c=null),c?(o.bindTexture(o.TEXTURE_2D,c.sharp),o.pixelStorei(o.UNPACK_PREMULTIPLY_ALPHA_WEBGL,!1),o.texImage2D(o.TEXTURE_2D,0,o.RGBA,o.RGBA,o.UNSIGNED_BYTE,e),o.generateMipmap(o.TEXTURE_2D)):c={sharp:this.texture(l,s,e,!0),near:null,far:null,w:l,h:s},c.near=this.blurred(c.sharp,c.w,c.h,Y,c.near),c.far=this.blurred(c.sharp,c.w,c.h,Math.max(r,Y),c.far),this.screens[a]=c,this.farBlur=r}setSize(e,t){this.sizePt.w=Math.max(e,1),this.sizePt.h=Math.max(t,1)}clearScreen(e){this.ok&&(this.dropScreen(this.screens[e]),this.screens[e]=null)}dropScreen(e){e&&(this.gl.deleteTexture(e.sharp),this.drop(e.near),this.drop(e.far))}patchScreen(e,t,i,r){if(!this.ok)return;let a=this.screens[e];if(!a)return;let{w:o,h:l}=Ve(t);if(i<0||r<0||i+o>a.w||r+l>a.h)return;let s=this.gl;s.bindTexture(s.TEXTURE_2D,a.sharp),s.pixelStorei(s.UNPACK_PREMULTIPLY_ALPHA_WEBGL,!1),s.texSubImage2D(s.TEXTURE_2D,0,i,r,s.RGBA,s.UNSIGNED_BYTE,t),s.generateMipmap(s.TEXTURE_2D)}reblur(e){if(!this.ok)return;let t=this.screens[e];t&&(t.near=this.blurred(t.sharp,t.w,t.h,Y,t.near),t.far=this.blurred(t.sharp,t.w,t.h,Math.max(this.farBlur,Y),t.far))}setBlur(e){if(!(!this.ok||e===this.farBlur)){this.farBlur=e;for(let t of[this.screens.content,this.screens.revealed])t&&(t.far=this.blurred(t.sharp,t.w,t.h,Math.max(e,Y),t.far))}}clear(){if(!this.ok)return;let e=this.gl;e.bindFramebuffer(e.FRAMEBUFFER,null),e.viewport(0,0,this.canvas.width,this.canvas.height),e.clearColor(0,0,0,0),e.clear(e.COLOR_BUFFER_BIT)}blankTexture(){if(!this.blank){let e=this.gl;this.blank=e.createTexture(),e.bindTexture(e.TEXTURE_2D,this.blank),e.texImage2D(e.TEXTURE_2D,0,e.RGBA,1,1,0,e.RGBA,e.UNSIGNED_BYTE,new Uint8Array(4)),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.NEAREST),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.NEAREST)}return this.blank}render(e,t,i,r,a={}){if(!this.ok)return;let o=this.screens.content;if(!o&&!this.alpha)return;if(!e&&this.alpha){this.clear();return}let l=a.same?o:this.screens.revealed??o,s=this.gl,c=this.canvas.width,h=this.canvas.height;s.bindFramebuffer(s.FRAMEBUFFER,null),s.viewport(0,0,c,h),s.disable(s.BLEND);let u=this.main;s.useProgram(u.p);let f=o?null:this.blankTexture();for(let m=0;m<6;m++){let S=m<3?o:l,L=S?m%3===0?S.sharp:m%3===1?S.near.tex:S.far.tex:f;s.activeTexture(s.TEXTURE0+m),s.bindTexture(s.TEXTURE_2D,L),s.uniform1i(u.loc(Ht[m]),m)}s.uniform2f(u.loc("uSize"),this.sizePt.w,this.sizePt.h),s.uniform2f(u.loc("uPx"),c,h);let d=!!e;if(s.uniform1i(u.loc("uLive"),d?1:0),!e){s.uniform1i(u.loc("uRevealed"),0),this.quadDraw(u);return}let v=o?Math.min(Math.max(a.gain??1,0),1):0,w=e.energy*v,y=e.gravity*v,p=this.field;p[0]=e.ox,p[1]=e.oy,p[2]=e.spine,p[3]=e.radius,p[4]=e.squash,p[5]=e.time,p[6]=w,p[7]=e.swell,p[8]=e.width,p[9]=e.height,p[10]=y,p[11]=e.glow,p[12]=e.clearRadius,p[13]=e.rim,p[14]=e.tilt,p[15]=e.ring?1:0,p[16]=e.hold,p[17]=e.launched?1:0,p[18]=e.hairClearRadius,s.uniform1fv(u.loc("uF"),p);let R=w>0;s.uniform1i(u.loc("uContent"),e.hasCleared?0:1),s.uniform1i(u.loc("uRevealed"),e.launched?1:0),s.uniform1i(u.loc("uLens"),R||y>0?1:0),s.uniform1i(u.loc("uSame"),a.same||l===o?1:0),s.uniform1i(u.loc("uRound"),a.round?1:0),s.uniform1f(u.loc("uFloor"),Math.min(Math.max(a.floor??(this.alpha?0:1),0),1)),s.uniform1f(u.loc("uAmplitude"),t.amplitude),s.uniform1f(u.loc("uLensWidth"),t.lensWidth),s.uniform1f(u.loc("uAberration"),t.aberration),s.uniform1f(u.loc("uBlur"),R?Math.max(t.blur,Y):0),s.uniform1f(u.loc("uBlurAhead"),t.blurAhead),s.uniform1f(u.loc("uBlurBehind"),t.blurBehind),s.uniform1f(u.loc("uNear"),Y);let x=Math.min(t.palette.colors.length,9);if(this.palKey!==t.palette){this.palKey=t.palette;for(let m=0;m<x;m++)this.pal.set(de(t.palette.colors[m]),m*3);this.ahead.set(de(t.palette.ahead)),this.behind.set(de(t.palette.behind))}if(s.uniform3fv(u.loc("uPal"),this.pal),s.uniform1i(u.loc("uPalCount"),Math.max(x,1)),s.uniform3fv(u.loc("uAhead"),this.ahead),s.uniform3fv(u.loc("uBehind"),this.behind),s.uniform1f(u.loc("uLead"),t.lead),s.uniform1f(u.loc("uTail"),t.tail),s.uniform1f(u.loc("uStrength"),t.strength),s.uniform1f(u.loc("uRimWidth"),t.rimWidth),s.uniform1f(u.loc("uRimSoftness"),t.rimSoftness),s.uniform1f(u.loc("uCorner"),t.cornerRadius),s.uniform1f(u.loc("uUneven"),t.rimUnevenness),s.uniform1f(u.loc("uPulse"),t.rimPulse),s.uniform1f(u.loc("uHairW"),t.hairlineWidth),s.uniform1f(u.loc("uHairO"),t.hairlineOpacity),s.uniform1f(u.loc("uHairWhite"),t.hairlineWhite),s.uniform1f(u.loc("uLight"),a.light?1:0),s.uniform3fv(u.loc("uLumps"),i),this.quadDraw(u),r&&r.count>0){let m=this.dot;s.enable(s.BLEND),s.blendFunc(s.ONE,s.ONE_MINUS_SRC_ALPHA),s.useProgram(m.p),s.uniform2f(m.loc("uSize"),this.sizePt.w,this.sizePt.h);let S=c/this.sizePt.w;s.uniform1f(m.loc("uScale"),S),s.uniform1f(m.loc("uLight"),a.light?1:0),s.uniform1f(m.loc("uPoint"),Math.ceil((t.particleSize+1)*S)+2),s.bindBuffer(s.ARRAY_BUFFER,this.dots),this.dotsSize<r.data.length&&(s.bufferData(s.ARRAY_BUFFER,r.data.byteLength,s.DYNAMIC_DRAW),this.dotsSize=r.data.length),s.bufferSubData(s.ARRAY_BUFFER,0,r.data,0,r.count*3),s.enableVertexAttribArray(0),s.vertexAttribPointer(0,3,s.FLOAT,!1,0,0),s.drawArrays(s.POINTS,0,r.count),s.disable(s.BLEND)}}prime(e,t,i,r,a={}){if(!this.ok)return;let o=this.gl;o.enable(o.SCISSOR_TEST),o.scissor(0,0,1,1),this.render(e,t,i,r,a),o.disable(o.SCISSOR_TEST),this.clear()}dispose(){if(!this.ok)return;let e=this.gl;this.dropScreen(this.screens.content),this.dropScreen(this.screens.revealed),this.screens={content:null,revealed:null},this.blank&&e.deleteTexture(this.blank),this.blank=null;for(let t of this.scratches.values())this.drop(t);this.scratches.clear();for(let t of[this.main,this.blur,this.copy,this.dot])e.deleteProgram(t.p);e.deleteBuffer(this.quad),e.deleteBuffer(this.dots)}};var ue="http://www.w3.org/1999/xhtml",te="http://www.w3.org/2000/svg",qt=new RegExp("^(?:"+["animation","transition","view-timeline","scroll-timeline","timeline-scope","view-transition","scroll-behavior","scroll-snap","scroll-margin","scroll-padding","scroll-marker","scroll-target","overscroll-behavior","anchor-","position-anchor","position-area","position-try","position-visibility","cursor$","pointer-events$","user-select$","-webkit-user-","-moz-user-","touch-action$","will-change$","resize$","caret-","interactivity$","app-region$","-webkit-app-region$","-webkit-tap-highlight","orphans$","widows$","page","break-","speak","interpolate-size$","field-sizing$","reading-flow$","reading-order$","-moz-window","-moz-force-broken","-moz-context-properties$","-moz-orient$","-webkit-line-grid","-webkit-nbsp-mode","-webkit-cursor","-webkit-touch-callout"].join("|")+")"),Xt=/(?:^|-)(?:block|inline)(?:-|$)|^border-(?:start|end)-(?:start|end)-radius$/,Vt=new Set("border-collapse border-spacing caption-side color color-scheme direction empty-cells font-family font-feature-settings font-kerning font-language-override font-optical-sizing font-palette font-size font-size-adjust font-stretch font-width font-style font-synthesis-weight font-synthesis-style font-synthesis-small-caps font-synthesis-position font-variant-alternates font-variant-caps font-variant-east-asian font-variant-emoji font-variant-ligatures font-variant-numeric font-variant-position font-variation-settings font-weight forced-color-adjust hanging-punctuation hyphenate-character hyphenate-limit-chars hyphens image-orientation image-rendering letter-spacing line-break line-height line-height-step list-style-image list-style-position list-style-type math-depth math-shift math-style overflow-wrap paint-order print-color-adjust quotes ruby-align ruby-position tab-size text-align text-align-last text-anchor text-autospace text-combine-upright text-decoration-skip-ink text-emphasis-color text-emphasis-position text-emphasis-style text-indent text-justify text-orientation text-rendering text-shadow text-size-adjust text-spacing-trim text-transform text-underline-offset text-underline-position text-wrap-mode text-wrap-style text-wrap white-space-collapse white-space visibility word-break word-spacing writing-mode fill fill-opacity fill-rule stroke stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width clip-rule color-interpolation color-interpolation-filters color-rendering shape-rendering marker-start marker-mid marker-end -webkit-font-smoothing -moz-osx-font-smoothing -webkit-text-fill-color -webkit-text-stroke-color -webkit-text-stroke-width -webkit-text-security -webkit-locale -webkit-rtl-ordering -webkit-text-orientation -webkit-writing-mode -webkit-line-break -webkit-border-horizontal-spacing -webkit-border-vertical-spacing -webkit-print-color-adjust -webkit-text-decorations-in-effect -webkit-text-size-adjust -webkit-hyphenate-character -webkit-text-emphasis-color -webkit-text-emphasis-position -webkit-text-emphasis-style -webkit-text-combine -webkit-ruby-position -webkit-text-zoom -webkit-box-direction -webkit-user-modify -moz-text-size-adjust -moz-tab-size -moz-box-direction -webkit-hyphens -webkit-text-underline-position -webkit-font-kerning -webkit-font-feature-settings".split(" ")),jt=new Set(["border-top-color","border-right-color","border-bottom-color","border-left-color","outline-color","text-decoration-color","column-rule-color","-webkit-text-decoration-color"]),Yt=new Set(["script","style","noscript","template","link","meta","title","head","base","source","track","param","datalist"]),Kt=new Set(["area","br","col","embed","hr","img","input","wbr"]),Zt=/^[A-Za-z_][\w.-]*$/,Qt=/^(?:(?:xlink|xml):)?[A-Za-z_][\w.-]*$/,je={"*":["dir","lang"],input:["type","placeholder","disabled","min","max","step","size","multiple","readonly"],textarea:["placeholder","rows","cols","disabled","readonly"],select:["multiple","size","disabled"],button:["disabled","type"],option:["disabled","label"],optgroup:["disabled","label"],progress:["value","max"],meter:["value","min","max","low","high","optimum"],td:["colspan","rowspan"],th:["colspan","rowspan"],col:["span"],colgroup:["span"],ol:["start","reversed","type"],li:["value"],details:["open"],dialog:["open"]},N=null,z=[],U=[],Le=[],Fe=0,pe=0,et=-1,tt=-1,nt=-1,ce=-1,Te=[],it=[],Pe={inh:[],non:[]},Ae=new Map;function Jt(){if(N&&N.frame.isConnected&&N.frame.contentDocument===N.doc&&N.hidden.isConnected)return!0;if(typeof document>"u")return!1;N?.frame.remove(),N=null,Ae.clear();let n=document.createElement("iframe");n.setAttribute("aria-hidden","true"),n.setAttribute("tabindex","-1"),n.setAttribute("data-dw-skip",""),n.style.cssText="position:fixed;left:0;top:0;width:0;height:0;border:0;margin:0;padding:0;visibility:hidden;pointer-events:none;",(document.body??document.documentElement).appendChild(n);let e=n.contentDocument,t=n.contentWindow;if(!e||!t)return n.remove(),!1;e.open(),e.write(`<!doctype html><html><head></head><body><div id="h" style="display:none"><svg xmlns="${te}"></svg></div></body></html>`),e.close();let i=e.getElementById("h");if(!i)return n.remove(),!1;if(N={frame:n,win:t,doc:e,hidden:i,svg:i.firstElementChild},!z.length){let r=e.createElement("div");i.appendChild(r);let a=t.getComputedStyle(r),o=[],l=[];for(let u=0;u<a.length;u++){let f=a[u];f.startsWith("--")||qt.test(f)||Xt.test(f)||(Vt.has(f)?o:l).push(f)}r.remove(),z=o,U=l,Le=l.map(u=>jt.has(u)),Fe=o.indexOf("color"),pe=o.indexOf("font-family"),et=l.indexOf("transform"),tt=l.indexOf("transform-origin"),nt=l.indexOf("perspective-origin"),ce=l.indexOf("appearance"),ce<0&&(ce=l.indexOf("-webkit-appearance"));let s=/^border-(?:top|right|bottom|left)-(?:width|style|color)$/,c=/^background-(?:color|image)$/,h=/^padding-(?:top|right|bottom|left)$/;it=l.map(u=>s.test(u)||c.test(u)||h.test(u)),Te=l.map((u,f)=>s.test(u)||c.test(u)?f:-1).filter(u=>u>=0)}return Pe=rt("div",ue,""),!0}function rt(n,e,t){let i=e===te,r=i?"svg:"+n:t?n+":"+t:n,a=Ae.get(r);if(a)return a;let o=N,l;try{l=i?o.doc.createElementNS(te,n):o.doc.createElement(n)}catch{l=o.doc.createElement("span")}t&&l.setAttribute("type",t),(i&&n!=="svg"?o.svg:o.hidden).appendChild(l);let s=o.win.getComputedStyle(l),c={inh:z.map(h=>s.getPropertyValue(h)),non:U.map(h=>s.getPropertyValue(h))};return l.remove(),Ae.set(r,c),c}var Z=new Map,Ee=new Map,en=400;function tn(n,e){if(Z.size>=en){let t=Z.keys().next().value;t!==void 0&&Z.delete(t)}Z.set(n,e)}function st(n){return new Promise(e=>{let t=new FileReader;t.onload=()=>e(typeof t.result=="string"?t.result:null),t.onerror=()=>e(null),t.readAsDataURL(n)})}async function nn(n){try{let e=new AbortController,t=setTimeout(()=>e.abort(),4e3),i=await fetch(n,{signal:e.signal});return clearTimeout(t),i.ok?await i.text():null}catch{return null}}async function ne(n){try{let e=new AbortController,t=setTimeout(()=>e.abort(),4e3),i=await fetch(n,{signal:e.signal});return clearTimeout(t),i.ok?await st(await i.blob()):null}catch{return null}}async function rn(n,e,t,i){try{let r=document.createElement("canvas");r.width=t,r.height=i;let a=r.getContext("2d");if(!a)return ne(e);a.imageSmoothingQuality="high",a.drawImage(n,0,0,t,i);let o=await new Promise(l=>r.toBlob(l,"image/webp",.96));if(o)return await st(o)}catch{}return ne(e)}function ot(n,e){let t=Ee.get(n);return t||(t=e().catch(()=>null).then(i=>{tn(n,i),Ee.delete(n)}),Ee.set(n,t)),t}var Ye=[],ke="",Ke=new Map,at=n=>n.trim().replace(/^(["'])(.*)\1$/,"$2"),Ce=n=>at(n).toLowerCase(),sn=n=>n.trim().toLowerCase().replace(/\bnormal\b/g,"400").replace(/\bbold\b/g,"700")||"400",on=n=>n.toLowerCase().split(",").map(e=>e.trim().replace(/^u\+/,"").split("-").map(t=>t.replace(/^0+(?=.)/,"")).join("-")).filter(Boolean).join(",")||"0-10ffff",lt=(n,e,t,i)=>`${Ce(n)}|${e.trim().toLowerCase()||"normal"}|${sn(t)}|${on(i)}`;function an(n){let e={},t=0,i="",r=0,a=o=>{let l=n.slice(r,o),s=l.indexOf(":");s>0&&(e[l.slice(0,s).trim().toLowerCase()]=l.slice(s+1).trim())};for(let o=0;o<n.length;o++){let l=n[o];i?l==="\\"?o++:l===i&&(i=""):l==='"'||l==="'"?i=l:l==="("?t++:l===")"?t=Math.max(0,t-1):l===";"&&t===0&&(a(o),r=o+1)}return a(n.length),e}var ln=["font-style","font-weight","font-stretch","font-width","unicode-range","font-feature-settings","font-variation-settings","ascent-override","descent-override","line-gap-override","size-adjust"];function Ze(n,e,t){let i=/@font-face\s*\{([^}]*)\}/gi,r;for(;r=i.exec(n);){let a=an(r[1]),o=a["font-family"],l=a.src;if(!o||!l)continue;let s=`font-family:"${at(o).replace(/["\\]/g,"\\$&")}";`;for(let c of ln)a[c]&&(s+=`${c}:${a[c]};`);t.push({family:Ce(o),key:lt(o,a["font-style"]??"",a["font-weight"]??"",a["unicode-range"]??""),descriptors:s,src:l,base:e})}}async function cn(){let n=Array.from(document.styleSheets),e=n.length+"|"+n.map(a=>a.href??a.ownerNode?.textContent?.length??0).join(",");if(e===ke)return Ye;let t=[],i=[],r=(a,o)=>{let l=a.href??document.baseURI,s;try{s=a.cssRules}catch{if(a.href){let h=a.href,u=Ke.get(h);u||Ke.set(h,u=nn(h)),i.push(u.then(f=>void(f&&Ze(f,h,t))))}return}let c=h=>{for(let u=0;u<h.length;u++){let f=h[u];if(f.constructor.name==="CSSFontFaceRule"||f.cssText.startsWith("@font-face"))Ze(f.cssText,l,t);else if(f.styleSheet&&o<4)r(f.styleSheet,o+1);else if(f.cssRules&&!f.cssText.startsWith("@keyframes"))try{c(f.cssRules)}catch{}}};c(s)};for(let a of n)r(a,0);if(document.adoptedStyleSheets)for(let a of document.adoptedStyleSheets)r(a,0);return await Promise.all(i),Ye=t,ke=e,t}function un(n,e){let t=/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)(?:\s*format\(\s*["']?([\w-]+)["']?\s*\))?/g,i=null,r;for(;r=t.exec(n);){let a=r[1]??r[2]??r[3]??"",o=a;if(!a.startsWith("data:"))try{o=new URL(a,e).href}catch{continue}let l=(r[4]??"").toLowerCase();if(l==="woff2"||/\.woff2(?:[?#]|$)/i.test(o))return{url:o,format:"woff2"};i??(i={url:o,format:l})}return i}async function hn(n){if(!n.size||!document.fonts)return"";let e=await cn();if(!e.length)return"";let t=new Set;document.fonts.forEach(l=>{l.status==="loaded"&&t.add(lt(l.family,l.style,l.weight,l.unicodeRange))});let i=e.filter(l=>n.has(l.family)&&(t.has(l.key)||!/url\(/i.test(l.src))),r=[],a=i.map(l=>{if(!/url\(/i.test(l.src))return{f:l,source:null};let s=un(l.src,l.base);return s&&!s.url.startsWith("data:")&&Z.get("u:"+s.url)===void 0&&r.push(ot("u:"+s.url,()=>ne(s.url))),{f:l,source:s}});r.length&&await Promise.all(r);let o="";for(let{f:l,source:s}of a){if(!s){o+=`@font-face{${l.descriptors}src:${l.src};}`;continue}let c=s.url.startsWith("data:")?s.url:Z.get("u:"+s.url);c&&(o+=`@font-face{${l.descriptors}src:url("${c}")${s.format?` format("${s.format}")`:""};}`)}return o}var ct=/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,Me=n=>/[&<>\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(n)?n.replace(ct,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"):n,K=n=>/[&<"\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(n)?n.replace(ct,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/"/g,"&quot;"):n;function ge(n,e,t){let i=Z.get(e);return i!==void 0?i:(n.missing.has(e)||n.missing.set(e,t),null)}var fn=/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/g;function ut(n,e){return n.replace(fn,(t,i,r,a)=>{let o=i??r??a??"";if(!o||o.startsWith("data:")||o.startsWith("#"))return t;let l;try{l=new URL(o,document.baseURI).href}catch{return t}let s=l.indexOf("#");if(s>=0&&l.slice(0,s)===location.href.split("#")[0])return`url("${l.slice(s)}")`;let c=ge(e,"u:"+l,()=>ne(l));return c?`url("${c}")`:"none"})}function dn(n,e){for(let t of n.split(","))e.families.add(Ce(t))}function mn(n,e){let t=n.currentSrc||n.src;if(!t)return null;if(t.startsWith("data:"))return t;if(!n.complete||!n.naturalWidth)return null;let i=n.naturalWidth,r=n.naturalHeight,a=Math.max(n.clientWidth,1)*e.o.scale,o=Math.max(n.clientHeight,1)*e.o.scale,l=Math.min(1,Math.max(a/i,o/r));if(l>.62||i*r<4e5||/\.svg(?:[?#]|$)/i.test(t))return ge(e,"u:"+t,()=>ne(t));let s=Math.max(1,Math.ceil(i*l/16)*16),c=Math.max(1,Math.round(s*r/i));return ge(e,`i:${t}|${s}`,()=>rn(n,t,s,c))}function pn(n){try{if(n instanceof HTMLCanvasElement)return n.width&&n.height?n.toDataURL():null;if(!n.videoWidth||n.readyState<2)return null;let e=document.createElement("canvas");return e.width=n.videoWidth,e.height=n.videoHeight,e.getContext("2d").drawImage(n,0,0),e.toDataURL("image/jpeg",.92)}catch{return null}}function gn(n){if(!n)return"";let e="";for(let t in n)e+=`${t}:${n[t]};`;return e}function Qe(n,e,t,i){let r=getComputedStyle(n,e),a=r.getPropertyValue("content");if(!a||a==="none"||a==="normal"||a==="-moz-alt-content"||r.getPropertyValue("display")==="none")return"";let o="",l="";for(let h=0;h<z.length;h++){let u=r.getPropertyValue(z[h]);h===Fe&&(l=u),u!==t[h]&&(o+=`${z[h]}:${u};`)}let s=Pe.non;for(let h=0;h<U.length;h++){let u=r.getPropertyValue(U[h]);u!==s[h]&&(Le[h]&&u===l||(u.indexOf("url(")>=0&&(u=ut(u,i)),o+=`${U[h]}:${u};`))}let c="dw"+i.classes++;return i.rules.push(`.${c}${e}{${o}}`),c}function ht(n,e,t,i,r){if(!(n===r.root)&&r.o.skip?.(n))return;let o=n.namespaceURI,l=o===te;if(!l&&o!==ue)return;let s=n.localName;if(!l&&Yt.has(s)||!Zt.test(s))return;let c=getComputedStyle(n);if(c.getPropertyValue("display")==="none")return;r.nodes++;let h="",u=null,f=!1;if(!l)if(s==="img"){let g=mn(n,r);g&&(h+=` src="${K(g)}"`)}else if(s==="canvas"||s==="video"){let g=pn(n);s="img",g&&(h+=` src="${K(g)}"`)}else if(s==="iframe"||s==="object"||s==="embed"||s==="audio")s="div",f=!0;else if(s==="textarea")u=n.value;else if(s==="input"){let g=n;g.type!=="file"&&(h+=` value="${K(g.value)}"`),g.checked&&(h+=' checked=""')}else s==="option"&&n.selected&&(h+=' selected=""');let d=!l&&(s==="input"||s==="button")?(n.getAttribute("type")??"").toLowerCase():"",v=rt(s,o,d),w=l?v:Pe,y=new Array(z.length),p="",R=v.inh,x=w.inh;for(let g=0;g<z.length;g++){let b=c.getPropertyValue(z[g]);y[g]=b,(e===null||R[g]!==x[g]||b!==e[g])&&(p+=`${z[g]}:${b};`)}let m=y[Fe];(e===null||y[pe]!==e[pe])&&dn(y[pe],r);let S=v.non,L=w.non,C=!i&&c.getPropertyValue("transform")==="none"&&(c.getPropertyValue("translate")||"none")==="none"&&(c.getPropertyValue("rotate")||"none")==="none"&&(c.getPropertyValue("scale")||"none")==="none"&&(c.getPropertyValue("offset-path")||"none")==="none",F=!1;if(!l&&ce>=0&&S[ce]!=="none")for(let g=0;g<Te.length;g++){let b=Te[g];if(c.getPropertyValue(U[b])!==S[b]){F=!0;break}}for(let g=0;g<U.length;g++){let b=c.getPropertyValue(U[g]),E=L[g],W=S[g]===E&&!(F&&it[g]);if(g===et&&i)b=b==="none"?i:`${i} ${b}`;else if(W&&(b===E||Le[g]&&b===m||g===tt&&C||g===nt&&c.getPropertyValue("perspective")==="none"))continue;b.indexOf("url(")>=0&&(b=ut(b,r)),p+=`${U[g]}:${b};`}p+=gn(r.o.force?.(n));let P=Qe(n,"::before",y,r),B=Qe(n,"::after",y,r);if(l){let g=n.attributes;for(let b=0;b<g.length;b++){let{name:E,value:W}=g[b];if(E==="style"||E==="class"||E==="xmlns"||E.startsWith("on")||E.startsWith("xmlns:")||!Qt.test(E))continue;let A=W;if((E==="href"||E==="xlink:href")&&A&&!A.startsWith("#")&&!A.startsWith("data:")){let k=A;try{k=new URL(A,document.baseURI).href}catch{continue}let I=ge(r,"u:"+k,()=>ne(k));if(!I)continue;A=I}h+=` ${E}="${K(A)}"`}}else{for(let b of je["*"]){let E=n.getAttribute(b);E!==null&&(h+=` ${b}="${K(E)}"`)}let g=je[s];if(g)for(let b of g){let E=n.getAttribute(b);E!==null&&(h+=` ${b}="${K(E)}"`)}}let D=P&&B?`${P} ${B}`:P||B,_=`<${s}${o!==t?` xmlns="${o}"`:""}${D?` class="${D}"`:""} style="${K(p)}"${h}`;if(!l&&Kt.has(s)){r.out.push(_+"/>");return}if(r.out.push(_+">"),u!==null)r.out.push(Me(u));else if(!f){let g=n.scrollLeft,b=n.scrollTop,E=g||b?`translate(${-g}px,${-b}px)`:"",W=n.shadowRoot,A=W?W.childNodes:n.childNodes;if(!l&&s==="slot"){let k=n.assignedNodes({flatten:!0});k.length&&(A=k)}for(let k=0;k<A.length;k++){let I=A[k];I.nodeType===1?ht(I,y,o,E,r):I.nodeType===3&&r.out.push(Me(I.data))}}r.out.push(`</${s}>`)}function Je(n,e){let t={o:e,root:n,out:[],rules:[],classes:0,nodes:0,missing:new Map,families:new Set};return ht(n,null,ue,"",t),t}var bn={"%":"%25","#":"%23","\n":"%0A","\r":"%0D","	":"%09"};function vn(n){return new Promise((e,t)=>{let i=new Image;i.onload=()=>e(i),i.onerror=()=>t(new Error("distortion-waves: the snapshot would not load")),i.src="data:image/svg+xml;charset=utf-8,"+n.replace(/[%#\n\r\t]/g,r=>bn[r])})}function ft(n){return!n||n==="transparent"||/(?:,|\/)\s*0(?:\.0+)?%?\s*\)$/.test(n)}var q;function wn(n){let e=/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/.exec(n);if(e)return[+e[1],+e[2],+e[3],e[4]===void 0?1:e[5]?+e[4]/100:+e[4]];if(q===void 0&&(q=typeof document<"u"?document.createElement("canvas").getContext("2d",{willReadFrequently:!0}):null),!q)return null;q.clearRect(0,0,1,1),q.fillStyle="#000",q.fillStyle=n,q.fillRect(0,0,1,1);let t=q.getImageData(0,0,1,1).data;return[t[0],t[1],t[2],t[3]/255]}function dt(n){if(typeof getComputedStyle!="function")return!1;let e=n.querySelector(':scope > [data-dw-layer="content"]'),t=e?[e]:[];for(let r=n;r;r=r.parentElement)t.push(r);for(let r of t){let a=getComputedStyle(r).backgroundColor;if(ft(a))continue;let o=wn(a);if(!o||o[3]<.5)continue;let l=s=>(s/=255)<=.04045?s/12.92:Math.pow((s+.055)/1.055,2.4);return .2126*l(o[0])+.7152*l(o[1])+.0722*l(o[2])>.3}let i=getComputedStyle(document.documentElement).colorScheme||"normal";return/dark/.test(i)?/light/.test(i)?!(typeof matchMedia=="function"&&matchMedia("(prefers-color-scheme: dark)").matches):!1:!0}function mt(n){for(let e=n.parentElement;e;e=e.parentElement){let t=getComputedStyle(e).backgroundColor;if(!ft(t))return t}return"#fff"}var yn=typeof navigator<"u"&&/AppleWebKit/.test(navigator.userAgent)&&!/Chrome|Chromium|Edg\//.test(navigator.userAgent),xn=typeof CSS<"u"&&typeof CSS.supports=="function"&&CSS.supports("zoom","2")&&!(typeof navigator<"u"&&/Firefox\//.test(navigator.userAgent));async function pt(n,e){if(!Jt())throw new Error("distortion-waves: no document to read styles in");let t=performance.now(),i=Je(n,e),r=performance.now()-t;if(i.missing.size){await Promise.all(Array.from(i.missing,([R,x])=>ot(R,x)));let p=performance.now();i=Je(n,e),r+=performance.now()-p}let a=await hn(i.families),o=performance.now(),l=+e.width.toFixed(3),s=+e.height.toFixed(3),c=Math.max(1,Math.round(e.width*e.scale)),h=Math.max(1,Math.round(e.height*e.scale)),u=a.length>0||i.out.some(p=>p.indexOf("data:")>=0),f=`<style>${Me(a+i.rules.join(""))}</style>`+i.out.join(""),d=xn&&e.scale!==1?`<svg xmlns="${te}" xmlns:xlink="http://www.w3.org/1999/xlink" width="${c}" height="${h}" viewBox="0 0 ${c} ${h}"><foreignObject x="0" y="0" width="${c}" height="${h}"><div xmlns="${ue}" style="position:relative;width:${c}px;height:${h}px;overflow:hidden;"><div style="position:relative;width:${l}px;height:${s}px;overflow:hidden;zoom:${+e.scale.toFixed(4)};">`+f+"</div></div></foreignObject></svg>":`<svg xmlns="${te}" xmlns:xlink="http://www.w3.org/1999/xlink" width="${l}" height="${s}" viewBox="0 0 ${l} ${s}"><foreignObject x="0" y="0" width="${l}" height="${s}"><div xmlns="${ue}" style="position:relative;width:${l}px;height:${s}px;overflow:hidden;">`+f+"</div></foreignObject></svg>",v=await vn(d);try{await v.decode()}catch{}yn&&u&&await new Promise(p=>setTimeout(p,60));let w=e.into??document.createElement("canvas");(w.width!==c||w.height!==h)&&(w.width=c,w.height=h);let y=w.getContext("2d",{alpha:!1});if(!y)throw new Error("distortion-waves: no 2D canvas");return y.setTransform(1,0,0,1,0,0),y.fillStyle="#fff",y.fillRect(0,0,c,h),y.fillStyle=e.background,y.fillRect(0,0,c,h),y.drawImage(v,0,0,c,h),{canvas:w,walk:r,raster:performance.now()-o,nodes:i.nodes,size:d.length}}function gt(){ke=""}var Sn=393*852,Rn=ae(.22,1,.36,1),bt=n=>n,En=.12,Tn=150,An=300,kn=9e6,Mn=3e4,Ln=2e3,Fn="button, a[href], [role=button], input, select, textarea, summary, label, [data-wave-source]",vt=(n,e,t)=>Math.min(Math.max(n,e),t),be=n=>parseFloat(n)||0,wt=n=>{let e=window;typeof e.requestIdleCallback=="function"?e.requestIdleCallback(n,{timeout:600}):window.setTimeout(n,1)},yt=new Map;function Pn(n,e,t=!1){if(!n)return e;if(typeof n!="string")return n;if(n in G)return G[n];if(!/^#?[0-9a-f]{6}$/i.test(n))return e;let i=n.replace("#","").toLowerCase()+(t?"|light":""),r=yt.get(i);if(!r){let a=Ue(i.slice(0,6));r=t?Oe(a):$e(a),yt.set(i,r)}return r}function Cn(n,e){if(n===e)return!0;if(!n||!e)return!1;let t=Object.keys(n);if(t.length!==Object.keys(e).length)return!1;let i=n,r=e;for(let a of t)if(i[a]!==r[a])return!1;return!0}var In=["content"],Wn=["content","revealed"],Ie=()=>({canvas:null,ready:!1,stale:!0,busy:!1,dirty:0,cost:0,last:0,began:0,broken:!1,nodes:0,size:0,walk:0,raster:0,count:0});function We(n,e,t){n.style.opacity=e>=1?"":String(Math.max(e,0)),n.style.pointerEvents=t?"":"none",n.toggleAttribute("inert",!t),t?n.removeAttribute("aria-hidden"):n.setAttribute("aria-hidden","true")}var ve=class{constructor(e,t,i=null){this.opts={};this.first=!0;this.destroyed=!1;this.canvas=null;this.renderer=null;this.failed=!1;this.positioned=!1;this.geom=null;this.geomDirty=!0;this.epoch=0;this.style=oe("vertical");this.styleDirty=!0;this.total=H(this.style);this.particles=[];this.particlesKey="";this.dots={data:new Float32Array(0),count:0};this.front=fe();this.probe=fe();this.spot={x:0,y:0,a:0};this.frame={floor:0,gain:0,round:!0,same:!0,light:!1};this.light=!1;this.patch=null;this.primed=!1;this.slots={content:Ie(),revealed:Ie()};this.waiting={content:!1,revealed:!1};this.p=0;this.run=null;this.runAt=0;this.raf=0;this.scrubbing=!1;this.fading=!1;this.mode=null;this.lensAt=null;this.lastProp=void 0;this.shown=NaN;this.srcEl=null;this.srcCss={x:0,y:0,w:1,h:1};this.focusCss=null;this.src={x:0,y:0,w:1,h:1};this.focus=null;this.held=!1;this.playOpts=null;this.launchAt=0;this.clearAt=1;this.press=null;this.pointerInside=!1;this.focusInside=!1;this.refreshTimer=0;this.releaseTimer=0;this.abort=new AbortController;this.still=null;this.lastGain=0;this.lastFloor=0;this.lastDraw=0;this.tick=e=>{this.raf=0;let t=this.run;if(!t){this.scrubbing&&this.paint(e);return}t.t0<0&&(t.t0=e);let i=t.dur>0?(e-t.t0)/t.dur:1;if(i>=1){this.finish();return}this.p=t.from+(t.to-t.from)*t.ease(i),this.paint(e),this.raf=requestAnimationFrame(this.tick)};this.root=e,this.a=t,this.b=i,getComputedStyle(e).position==="static"&&(e.style.position="relative",this.positioned=!0),this.still=typeof matchMedia=="function"?matchMedia("(prefers-reduced-motion: reduce)"):null,this.observer=new MutationObserver(r=>this.onMutations(r)),this.observer.observe(e,{subtree:!0,childList:!0,attributes:!0,characterData:!0}),this.resizer=new ResizeObserver(()=>this.onResize()),this.resizer.observe(e),this.listen()}update(e){if(this.destroyed)return;let t=this.opts;this.opts=e;let i=this.first;this.first=!1,(i||t.type!==e.type||t.palette!==e.palette||t.appearance!==e.appearance||!Cn(t.waveStyle,e.waveStyle))&&(this.styleDirty=!0),(i||t.scale!==e.scale||t.resolution!==e.resolution||t.cornerRadius!==e.cornerRadius)&&(this.geomDirty=!0);let r=e.revealed,a=r!==void 0&&r!==this.lastProp;if(r!==void 0&&(this.lastProp=r),e.scrub!=null){this.scrubTo(e.scrub);return}if(this.scrubbing){this.scrubbing=!1,this.go(r??this.p>=.5?1:0);return}if(i){this.p=r?1:0,this.held=!1,this.show(this.p),e.prewarm!==!1&&this.warm();return}if(a){this.go(r?1:0);return}(this.styleDirty||this.geomDirty)&&!this.run&&this.p>0&&this.p<1&&this.invalidate()}setRevealedLayer(e){e!==this.b&&(this.b=e,this.slots.revealed=Ie(),this.renderer?.clearScreen("revealed"),this.shown=NaN,!this.run&&!this.scrubbing&&this.show(this.p>=1?1:0))}play(e){this.destroyed||(this.halt(),this.scrubbing=!1,this.p=0,this.held=!1,this.show(0),this.playOpts=e??null,this.go(1))}reverse(){this.destroyed||(this.scrubbing=!1,this.go(0))}reset(){this.destroyed||(this.halt(),this.scrubbing=!1,this.p=0,this.held=!1,this.mode=null,this.renderer?.clear(),this.canvas&&(this.canvas.style.display="none"),this.show(0),this.rest())}async prepare(){this.destroyed||this.opts.capture===!1||this.motionless()||!this.ensureRenderer()||(this.flush(),await Promise.all(this.needed().map(e=>this.fresh(e)?void 0:this.capture(e))))}get debug(){let e=t=>({ready:t.ready,stale:t.stale,busy:t.busy,cost:t.cost,walk:t.walk,raster:t.raster,nodes:t.nodes,size:t.size,count:t.count});return{progress:this.p,running:!!this.run,mode:this.fading?"fade":this.mode,gain:this.lastGain,floor:this.lastFloor,draw:this.lastDraw,clearAt:this.clearAt,duration:this.total,geometry:this.geom,source:this.src,webgl:!!this.renderer&&!this.renderer.lost,content:e(this.slots.content),revealed:e(this.slots.revealed)}}destroy(){this.destroyed||(this.destroyed=!0,this.halt(),clearTimeout(this.refreshTimer),clearTimeout(this.releaseTimer),this.abort.abort(),this.observer.disconnect(),this.resizer.disconnect(),this.dropRenderer(),this.positioned&&(this.root.style.position=""))}measure(){this.geomDirty=!1;let e=this.root,t=e.getBoundingClientRect(),i=getComputedStyle(e),r=e.offsetWidth,a=r>0&&t.width>0?t.width/r:1;(!(a>0)||Math.abs(a-1)<.01)&&(a=1);let o=be(i.borderLeftWidth),l=be(i.borderTopWidth),s=be(i.borderRightWidth),c=be(i.borderBottomWidth),h=t.width/a,u=t.height/a,f=Math.max(h-o-s,1),d=Math.max(u-l-c,1),v=Math.min(h,u)/2,w=(k,I)=>{let O=k.split(" ")[0],$=parseFloat(O)||0;return Math.max(Math.min(O.endsWith("%")?$/100*h:$,v)-I,0)},y=w(i.borderTopLeftRadius,o),p=w(i.borderTopRightRadius,s),R=w(i.borderBottomRightRadius,s),x=w(i.borderBottomLeftRadius,o),m=this.opts.cornerRadius,S=m!=null&&m>=0?m:Math.max(y,p,R,x),L=m!=null&&m>=0&&y+p+R+x===0?`${m}px`:`${y}px ${p}px ${R}px ${x}px`,C=this.opts.scale??"auto",F=typeof C=="number"&&C>0?C:vt(Math.sqrt(f*d/Sn),.6,2.2),P=this.renderer?.maxTextureSize||4096,B=this.opts.resolution&&this.opts.resolution>0?this.opts.resolution:(window.devicePixelRatio||1)*a,D=Math.min(B,Math.sqrt(kn/(f*d)),P/f,P/d),_=Math.max(1,Math.round(f*D)),g=Math.max(1,Math.round(d*D)),b=this.geom,E=!b||b.W!==_||b.H!==g||b.w!==f||b.h!==d||b.bl!==o||b.bt!==l,W=!b||b.k!==F||b.radius!==S;this.geom={w:f,h:d,bw:h,bh:u,bl:o,bt:l,anc:a,k:F,vw:f/F,vh:d/F,bs:D,W:_,H:g,radius:S,radii:L};let A=this.canvas;if(A&&((A.width!==_||A.height!==g)&&(A.width=_,A.height=g),A.style.borderRadius!==L&&(A.style.borderRadius=L)),E&&(this.epoch++,this.slots.content.stale=!0,this.slots.revealed.stale=!0),(E||W||this.styleDirty)&&(this.restyle(),this.run||this.scrubbing)){if(this.srcEl?.isConnected){let k=this.srcEl.getBoundingClientRect();k.width>0&&k.height>0&&(this.srcCss=this.local(k))}this.retime()}}lightNow(){let e=this.opts.appearance??"auto";return e==="auto"?dt(this.root):e==="light"}local(e){let t=this.geom,i=this.root.getBoundingClientRect();return{x:(e.left-i.left)/t.anc-t.bl,y:(e.top-i.top)/t.anc-t.bt,w:e.width/t.anc,h:e.height/t.anc}}restyle(){let e=this.geom;if(!e)return;this.styleDirty=!1;let t=this.opts,i=oe(t.type??"vertical"),r=t.waveStyle;if(r){let l=i,s=r;for(let c in s){let h=s[c];c!=="palette"&&c!=="type"&&c!=="cornerRadius"&&typeof h=="number"&&isFinite(h)&&(l[c]=h)}}this.light=this.lightNow(),i.palette=Pn(t.palette??r?.palette,i.palette,this.light),i.cornerRadius=e.radius/e.k;let a=Math.sqrt(e.k);i.hairlineWidth/=a,i.particleSize/=a,this.style=this.light?Ne(i):i,this.total=H(i);let o=`${Math.round(i.particleCount)}|${i.particleSize}|${i.particleLife}`;o!==this.particlesKey&&(this.particlesKey=o,this.particles=He(i),this.dots.data.length<this.particles.length*3&&(this.dots={data:new Float32Array(this.particles.length*3),count:0}))}aim(e){let t=this.opts,i=this.playOpts?.source??t.source;if(e===0&&this.held&&i==null)return;let r=this.geom,a=performance.now(),o=this.press&&a-this.press.t<Ln?this.press:null,l=null,s=null;if(i&&typeof i.getBoundingClientRect=="function"?l=i:i&&"current"in i?l=i.current:i&&(s=i),!l&&!s){if(o?.el?.isConnected)l=o.el;else if(!o){let d=document.activeElement;d&&d!==this.root&&this.root.contains(d)&&(l=d)}}if(l){let d=l.getBoundingClientRect();d.width>0&&d.height>0?s=this.local(d):l=null}let c=t.type??"vertical",h=o?this.local({left:o.x,top:o.y,width:0,height:0}):null,u=null,f=this.playOpts&&"focus"in this.playOpts?this.playOpts.focus:t.focus;if(f!==void 0?u=f:h&&(!l||l===o.el)&&(u={x:h.x,y:h.y}),!s){let d=r.k;if(c==="center"){let v=h??{x:r.w/2,y:r.h/2};s={x:v.x-29*d,y:v.y-29*d,w:58*d,h:58*d}}else if(c==="horizontal"){let v=Math.min(r.h*.5,240*d);s={x:-20*d,y:(r.h-v)/2,w:40*d,h:v}}else{let v=Math.min(r.w-48*d,345*d);s={x:(r.w-v)/2,y:r.h-82*d,w:v,h:58*d}}}this.srcEl=l,this.srcCss=s,this.focusCss=u}retime(){let e=this.geom,t=this.style,i=e.k,r=this.srcCss;this.src={x:r.x/i,y:r.y/i,w:r.w/i,h:r.h/i},this.focus=this.focusCss?{x:this.focusCss.x/i,y:this.focusCss.y/i}:null,this.total=H(t),this.launchAt=t.anticipation/this.total;let a=s=>ee(s,this.src,e.vw,e.vh,t,this.focus,this.probe).hasCleared;if(!a(1)){this.clearAt=1;return}let o=this.launchAt,l=1;for(let s=0;s<22;s++){let c=(o+l)/2;a(c)?l=c:o=c}this.clearAt=l}motionless(){let e=this.opts.reducedMotion??"system";return e==="always"||e==="system"&&!!this.still?.matches}needed(){return this.b?Wn:In}fresh(e){let t=this.slots[e];return t.ready&&!t.stale}halt(){cancelAnimationFrame(this.raf),this.raf=0,this.run=null,this.fading=!1,this.playOpts=this.playOpts&&null}go(e){if(this.destroyed)return;clearTimeout(this.refreshTimer),clearTimeout(this.releaseTimer),this.flush();let t=!this.run&&(this.p<=0||this.p>=1);if(t&&this.p===e){this.playOpts=null;return}if(cancelAnimationFrame(this.raf),this.raf=0,this.motionless()||!this.ensureRenderer()){this.renderer?.clear(),this.canvas&&(this.canvas.style.display="none"),this.fading=!0,this.mode=null,this.run={from:this.p,to:e,t0:-1,dur:An*Math.abs(e-this.p),ease:bt},this.raf=requestAnimationFrame(this.tick);return}this.fading=!1,t&&this.lightNow()!==this.light&&(this.styleDirty=!0),this.measure(),(t||this.geomDirty)&&(this.aim(e),this.mode=null),this.retime(),this.playOpts=null;let i=this.total;if(this.run={from:this.p,to:e,t0:-1,dur:(e===1?i:i/Math.max(this.style.returnSpeed,.05))*1e3,ease:e===1?bt:Rn},t){let r=this.opts.capture!==!1;this.runAt=performance.now();let a=r;for(let o of this.needed()){let l=this.fresh(o);this.waiting[o]=r&&!l,l||(a=!1,r&&!this.slots[o].busy&&this.capture(o))}this.lensAt=a?-1/0:null}this.canvas.style.display="block",this.raf=requestAnimationFrame(this.tick)}paint(e){if(this.fading||!this.renderer||this.renderer.lost){this.show(this.p);return}let t=performance.now();this.draw(e),this.lastDraw=performance.now()-t}invalidate(){!this.raf&&!this.destroyed&&(this.raf=requestAnimationFrame(this.tick))}finish(){let e=this.run.to;this.run=null,this.p=e,this.fading=!1,this.mode=null,this.lensAt=null,this.waiting.content=this.waiting.revealed=!1,this.lastGain=this.lastFloor=0,this.held=e===1,this.renderer&&!this.renderer.lost&&this.renderer.clear(),this.canvas&&(this.canvas.style.display="none"),this.show(e),this.rest(),this.opts.onFinish?.(e===1)}scrubTo(e){let t=vt(e,0,1);if(!this.scrubbing){let i=!this.run&&(this.p<=0||this.p>=1);if(this.halt(),this.scrubbing=!0,clearTimeout(this.refreshTimer),clearTimeout(this.releaseTimer),this.flush(),this.motionless()||!this.ensureRenderer())this.fading=!0;else{if(this.measure(),i&&(this.aim(1),this.mode=null),this.retime(),this.waiting.content=this.waiting.revealed=!1,this.lensAt=-1/0,this.opts.capture!==!1)for(let r of this.needed())!this.fresh(r)&&!this.slots[r].busy&&this.capture(r);this.canvas.style.display="block"}}t===this.p&&this.shown===this.shown&&!this.styleDirty&&!this.geomDirty||(this.p=t,this.invalidate())}draw(e){let t=this.renderer;this.geomDirty?this.measure():this.styleDirty&&(this.restyle(),this.retime());let i=this.geom,r=this.style,a=this.p;if(a<=0||a>=1){t.clear(),this.lastGain=this.lastFloor=0,this.show(a>=1?1:0);return}let o=!!this.b,l=ee(a,this.src,i.vw,i.vh,r,this.focus,this.front),s=this.slots.content,c=this.slots.revealed,h=this.opts.capture!==!1,u=h&&s.ready&&!this.waiting.content&&(!o||c.ready&&!this.waiting.revealed),f=0;u&&(this.lensAt===null&&(this.lensAt=e),f=this.scrubbing||this.lensAt===-1/0?1:M(0,Tn,e-this.lensAt));let d=0,v=!0,w=u,y=En/this.total;o&&(!this.scrubbing&&this.mode===null&&a>this.launchAt&&a<this.clearAt+y&&(this.mode=u?"lens":"plain"),!this.scrubbing&&this.mode!==null&&(w=this.mode==="lens"),w?(v=!1,a>=this.clearAt?(this.show(1),d=1-M(this.clearAt,this.clearAt+y,a)):this.show(0)):(f=0,this.show(l.hasCleared?1:l.launched?M(.08,.7,l.moved):0))),this.lastGain=f,this.lastFloor=d,t.setSize(i.vw,i.vh),t.setBlur(r.blur);let p=Se(a*this.total,i.vw,i.vh,r.cornerRadius,r.rimPulse),R=this.dots,x=0;if(l.time>0){let S=this.src,L=this.particles,C=this.spot;for(let F=0;F<L.length;F++){let P=L[F];qe(P,l,S,r,C),!(C.a<=.002)&&(R.data[x*3]=C.x,R.data[x*3+1]=C.y,R.data[x*3+2]=Math.floor(P.size*10)+Math.min(C.a,.999),x++)}}R.count=x;let m=this.frame;m.floor=d,m.gain=f,m.same=v,m.light=this.light,u&&this.patchLive(),t.render(l,r,p,R,m),h&&this.chase(e,l,f>0&&(l.energy>0||l.gravity>0)||d>0||o&&w&&l.launched&&a<this.clearAt+y)}patchLive(){let e=this.renderer,t=this.geom;if(!e||!t)return;let i=this.root.querySelectorAll("canvas[data-dw-live]");if(!i.length)return;let r=!1,a=!1;for(let o=0;o<i.length;o++){let l=i[o],s=this.a.contains(l)?"content":this.b&&this.b.contains(l)?"revealed":null;if(!s||!l.width||!l.height)continue;let c=this.slots[s].canvas;if(!c||!e.has(s))continue;let h=this.local(l.getBoundingClientRect()),u=t.bs,f=h.x*u,d=h.y*u,v=Math.max(0,Math.floor(f)),w=Math.max(0,Math.floor(d)),y=Math.min(c.width,Math.ceil(f+h.w*u)),p=Math.min(c.height,Math.ceil(d+h.h*u));if(y<=v||p<=w)continue;let R=y-v,x=p-w,m=this.patch;m||(m=this.patch=document.createElement("canvas")),(m.width!==R||m.height!==x)&&(m.width=R,m.height=x);let S=m.getContext("2d");if(!S)return;S.setTransform(1,0,0,1,0,0),S.globalCompositeOperation="copy",S.drawImage(c,v,w,R,x,0,0,R,x),S.globalCompositeOperation="source-over",S.drawImage(l,0,0,l.width,l.height,f-v,d-w,h.w*u,h.h*u),e.patchScreen(s,m,v,w),s==="content"?r=!0:a=!0}r&&e.reblur("content"),a&&e.reblur("revealed")}chase(e,t,i){let r=this.opts.live??!0,a=this.needed();for(let o=0;o<a.length;o++){let l=a[o],s=this.slots[l];if(!(s.busy||s.broken)){if(this.waiting[l]||!s.ready){this.capture(l);continue}if(r===!1||!i||this.scrubbing){this.scrubbing&&s.stale&&this.capture(l);continue}e-s.last<Math.max(90,s.cost*6)||(!s.stale&&r==="animations"&&this.animating(l)&&(s.stale=!0),s.stale&&this.capture(l))}}}animating(e){let t=e==="content"?this.a:this.b;return!t||typeof t.getAnimations!="function"?!1:t.getAnimations({subtree:!0}).some(i=>i.playState==="running")}show(e){if(e===this.shown)return;this.shown=e;let t=this.b;if(!t)We(this.a,1,!0);else{let i=e>.5;We(this.a,e>=1?0:1,!i),We(t,e,i)}this.flush()}ensureRenderer(){if(this.renderer)return this.renderer.lost?null:this.renderer;if(this.failed||this.destroyed)return null;let e=document.createElement("canvas");e.setAttribute("data-dw-skip",""),e.setAttribute("aria-hidden","true");let t=e.style;t.position="absolute",t.left=t.top="0",t.width=t.height="100%",t.pointerEvents="none",t.zIndex="1",t.display="none";let i=new le(e,{alpha:!0});if(!i.ok)return this.failed=!0,null;let r={signal:this.abort.signal};return e.addEventListener("webglcontextlost",a=>{a.preventDefault(),this.slots.content.ready=this.slots.revealed.ready=!1,this.run&&this.finish()},r),e.addEventListener("webglcontextrestored",()=>{this.destroyed||this.canvas!==e||(this.renderer=new le(e,{alpha:!0}),this.primed=!1,this.slots.content.stale=this.slots.revealed.stale=!0,this.scheduleRefresh(!0))},r),this.root.appendChild(e),this.canvas=e,this.renderer=i,this.primed=!1,this.slots.content.ready=this.slots.revealed.ready=!1,this.geomDirty=!0,this.flush(),i}dropRenderer(){let e=this.renderer,t=this.canvas;this.renderer=null,this.canvas=null;for(let i of["content","revealed"]){let r=this.slots[i];r.ready=!1,r.stale=!0,r.canvas=null}e?.ok&&(e.dispose(),t?.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext()),t?.remove(),this.destroyed||this.flush()}async capture(e){let t=this.slots[e],i=e==="content"?this.a:this.b,r=this.renderer;if(t.busy||this.destroyed||!i||!r||r.lost)return;this.flush(),(this.geomDirty||!this.geom)&&this.measure();let a=this.geom,o=this.root,l=this.canvas,s=e==="content"?this.b:this.a,c=t.dirty,h=this.epoch,u=performance.now();t.busy=!0,t.began=u;let f=!1;try{let d=p=>p===l||p===s||p.hasAttribute("data-dw-skip")||p.hasAttribute("data-dw-live"),v=mt(o),w,y=this.opts.capture;if(typeof y=="function")w=await y({element:o,slot:e,width:a.w,height:a.h,scale:a.bs,background:v,ignore:d});else{let p={"border-radius":"0",position:"absolute",left:`${-a.bl}px`,top:`${-a.bt}px`,right:"auto",bottom:"auto",margin:"0",transform:"none",translate:"none",rotate:"none",scale:"none",opacity:"1",visibility:"visible",width:`${a.bw}px`,height:`${a.bh}px`,"box-sizing":"border-box","min-width":"0","min-height":"0","max-width":"none","max-height":"none"},R={opacity:"1",visibility:"visible"},x=await pt(o,{width:a.w,height:a.h,scale:a.bs,background:v,skip:d,force:m=>m===o?p:m===i?R:void 0,into:t.canvas??void 0});t.canvas=x.canvas,t.walk=x.walk,t.raster=x.raster,t.nodes=x.nodes,t.size=x.size,w=x.canvas}if(this.destroyed||this.renderer!==r||r.lost||h!==this.epoch)return;r.setScreen(w,a.vw,a.vh,this.style.blur,e),t.ready=!0,t.stale=t.dirty!==c,t.broken=!1,t.count++,f=!0}catch(d){t.broken=!0,typeof console<"u"&&console.warn("distortion-waves: could not picture the element; the wave runs without its lens.",d)}finally{t.busy=!1,t.last=performance.now(),t.cost=t.last-u}this.destroyed||(f&&(u>=this.runAt||!t.stale)&&(this.waiting[e]=!1),t.broken&&(this.waiting[e]=!1),this.scrubbing?this.invalidate():this.run||(f&&this.prime(),this.scheduleRefresh()))}prime(){let e=this.renderer,t=this.geom;if(this.primed||!e||e.lost||!t)return;let i=this.needed();for(let c=0;c<i.length;c++)if(!this.slots[i[c]].ready)return;this.primed=!0;let r=this.style,a=Math.min(t.vw,t.vh)/4,o={x:(t.vw-a)/2,y:(t.vh-a)/2,w:a,h:a},l=ee((r.anticipation+r.travel*.1)/H(r),o,t.vw,t.vh,r,null,this.probe),s=this.dots.data.length>=3?this.dots:null;s&&(s.data[0]=t.vw/2,s.data[1]=t.vh/2,s.data[2]=10.5,s.count=1),e.setSize(t.vw,t.vh),e.setBlur(r.blur),e.prime(l,r,Se(0,t.vw,t.vh,r.cornerRadius,r.rimPulse),s,{floor:0,gain:1,round:!0,same:!this.b}),s&&(s.count=0)}warm(){this.opts.capture!==!1&&wt(()=>{this.destroyed||this.run||this.scrubbing||this.motionless()||!this.ensureRenderer()||(this.refresh(),this.rest())})}refresh(){if(!(this.destroyed||this.run||this.scrubbing||this.opts.capture===!1||!this.renderer||this.renderer.lost)){this.flush();for(let e of this.needed()){let t=this.slots[e];!this.fresh(e)&&!t.busy&&!t.broken&&this.capture(e)}}}scheduleRefresh(e=!1){if(this.destroyed||this.run||this.scrubbing||this.opts.capture===!1||!this.renderer||this.renderer.lost||!e&&!this.pointerInside&&!this.focusInside||this.fresh("content")&&(!this.b||this.fresh("revealed")))return;clearTimeout(this.refreshTimer);let t=Math.max(this.slots.content.cost,this.slots.revealed.cost);this.refreshTimer=window.setTimeout(()=>wt(()=>this.refresh()),Math.max(140,t*8))}rest(){this.destroyed||(this.scheduleRefresh(),clearTimeout(this.releaseTimer),!(this.pointerInside||this.focusInside||!this.renderer)&&(this.releaseTimer=window.setTimeout(()=>{this.destroyed||this.run||this.scrubbing||this.pointerInside||this.focusInside||this.dropRenderer()},Mn)))}mark(e){if(e&&e!==this.root){let o=e.nodeType===1?e:e.parentElement,l=o&&typeof o.closest=="function"?o.closest("[data-dw-skip],canvas[data-dw-live]"):null;if(l&&this.root.contains(l))return!1}let t=this.slots.content,i=this.slots.revealed,r=!!e&&this.a.contains(e);return!r&&!!e&&!!this.b&&this.b.contains(e)||(t.dirty++,t.stale=!0,t.broken=!1),r||(i.dirty++,i.stale=!0,i.broken=!1),!0}onMutations(e){let t=!1;for(let i of e){let r=i.target;if(r!==this.canvas){if(i.type==="attributes"){if((r===this.a||r===this.b)&&(i.attributeName==="style"||i.attributeName==="inert"||i.attributeName==="aria-hidden"))continue}else if(i.type==="childList"&&r===this.root){let a=!0;for(let o of[i.addedNodes,i.removedNodes])for(let l=0;l<o.length;l++){let s=o[l];s.nodeType===1&&s.hasAttribute("data-dw-skip")||(a=!1)}if(a)continue}this.mark(r)&&(t=!0)}}t&&this.scheduleRefresh()}flush(){let e=this.observer.takeRecords();e.length&&this.onMutations(e)}onResize(){let e=this.geom;this.geomDirty=!0,e&&(this.scrubbing?this.invalidate():this.run||this.scheduleRefresh(!0))}listen(){let e=this.root,t={signal:this.abort.signal,passive:!0},i={...t,capture:!0},r=o=>{this.mark(o.target)&&this.scheduleRefresh()};e.addEventListener("pointerdown",o=>{let l=o.target,s=l&&typeof l.closest=="function"?l.closest(Fn):null;this.press={el:s&&e.contains(s)?s:null,x:o.clientX,y:o.clientY,t:performance.now()}},i),e.addEventListener("pointerenter",()=>{this.pointerInside=!0,clearTimeout(this.releaseTimer),!this.renderer&&!this.run&&this.opts.capture!==!1?this.warm():this.scheduleRefresh()},t),e.addEventListener("pointerleave",()=>{this.pointerInside=!1,!this.run&&!this.scrubbing&&this.rest()},t),e.addEventListener("pointerover",r,t),e.addEventListener("pointerout",r,t),e.addEventListener("focusin",o=>{this.focusInside=!0,clearTimeout(this.releaseTimer),r(o)},t),e.addEventListener("focusout",o=>{let l=o.relatedTarget;this.focusInside=!!l&&e.contains(l),r(o),!this.focusInside&&!this.run&&!this.scrubbing&&this.rest()},t);for(let o of["input","change","transitionend","animationend"])e.addEventListener(o,r,t);e.addEventListener("scroll",r,i),e.addEventListener("load",o=>{this.mark(o.target),this.scheduleRefresh(!0)},i),document.fonts?.addEventListener?.("loadingdone",()=>{gt(),this.mark(null),this.scheduleRefresh(!0)},t)}};return At(Dn);})();
