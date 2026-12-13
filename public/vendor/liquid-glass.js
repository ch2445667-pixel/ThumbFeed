(() => {
if (customElements.get("liquid-glass")) return;
// WebGL 2. Positions are in top-left logical coordinates, independent of device pixels.
// Pass an image, video, or canvas to source(). Reuse the same renderer between frames.
class LiquidGlass {
  constructor(canvas) {
    const gl=this.gl=canvas.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:true});
    if(!gl) throw Error("This demo needs WebGL 2. Enable graphics acceleration and reopen the file.");
    const program=this.program=gl.createProgram();
    const attach=(kind,src)=>{
      const s=gl.createShader(kind);
      gl.shaderSource(s,src);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(program,s);gl.deleteShader(s);
    };
    attach(gl.VERTEX_SHADER,`#version 300 es
    out vec2 uv;
    void main() {
      vec2 p=vec2((gl_VertexID<<1)&2, gl_VertexID&2);
      gl_Position=vec4(p*2.-1.,0.,1.);
      uv=vec2(p.x,1.-p.y);
    }`);
    attach(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    uniform sampler2D plate;
    uniform vec2 size,center,halfSize,viewScale,viewOffset;
    uniform float radius,bend,split,shine,softness;
    in vec2 uv;
    out vec4 pixel;

    float roundBox(vec2 p,float r){
      vec2 q=abs(p)-halfSize+r;
      return length(max(q,0.))+min(max(q.x,q.y),0.)-r;
    }
    // The two sides of a fold sample the same texel. A separate normal
    // envelope keeps that turning point smooth at the rounded corners.
    vec2 offsetAt(vec2 p,float scale){
      vec2 t=max((halfSize-abs(p))/scale,vec2(0.));
      vec2 u=pow(max(1.-t/107.,0.),vec2(4.44));
      vec2 w=exp(-t/34.)*pow(clamp((95.-t)/44.,0.,1.),vec2(1.6));
      float lengthUV=pow(dot(pow(u,vec2(2.55)),vec2(1.)),1./2.55);
      return -sign(p)*w*inversesqrt(dot(w,w)+1.e-9)*lengthUV*77.75*scale*bend;
    }
    vec2 project(vec2 u){return (u-.5)*viewScale+.5+viewOffset;}
    vec3 readAt(vec2 v){return textureLod(plate,project(v),0.).rgb;}
    // Nine bilinear taps of a prefiltered level, blended between adjacent
    // mip levels. Softness is a radius in logical pixels, independent of bend.
    vec3 frosted(vec2 v,float radiusPx){
      vec2 st=project(v);
      vec2 delta=radiusPx*viewScale/size;
      float level=log2(max(1.,delta.y*float(textureSize(plate,0).y)*.94));
      vec2 dx=vec2(delta.x*.78,0.),dy=vec2(0.,delta.y*.78);
      vec3 result=textureLod(plate,st,level).rgb*4.;
      result+=2.*(textureLod(plate,st+dx,level).rgb+textureLod(plate,st-dx,level).rgb
                +textureLod(plate,st+dy,level).rgb+textureLod(plate,st-dy,level).rgb);
      result+=textureLod(plate,st+dx+dy,level).rgb+textureLod(plate,st-dx-dy,level).rgb
             +textureLod(plate,st+dx-dy,level).rgb+textureLod(plate,st-dx+dy,level).rgb;
      return result/16.;
    }
    void main(){
      vec2 p=uv*size-center;
      float s=min(halfSize.x/141.5,halfSize.y/194.5);
      float r=min(radius,min(halfSize.x,halfSize.y));
      float d=roundBox(p,r);
      float aa=max(.45,fwidth(d));
      vec3 base=readAt(uv);
      if(d>max(1.8*s,aa*1.5)){pixel=vec4(base,1.);return;}
      vec2 offs=offsetAt(p,s);
      // A capsule needs a continuous radial normal along its end caps.
      float rounded=smoothstep(.28,1.,r/min(halfSize.x,halfSize.y));
      if(rounded>0.){
        vec2 axis=max(halfSize-r,0.);
        vec2 v=p-clamp(p,-axis,axis);
        float falloff=pow(max(1.+min(d,0.)/(107.*s),0.),4.44);
        offs=mix(offs,-v/max(length(v),.001)*77.75*s*bend*falloff,rounded);
      }
      vec2 q=uv+offs/size;
      vec2 chroma=offs*split*.032/size;
      vec3 lens;
      if(softness<=0.){
        lens=vec3(readAt(q+chroma).r,readAt(q).g,readAt(q-chroma).b);
      }else{
        lens=frosted(q,softness);
        if(dot(chroma,chroma)>1.e-10){
          lens.r=frosted(q+chroma,softness).r;
          lens.b=frosted(q-chroma,softness).b;
        }
      }
      float edge=max(0.,-d/s);
      float veil=.021+.011*exp(-edge/16.);
      lens=mix(lens,vec3(.91,.94,1.),veil);
      lens*=1.-.038*exp(-edge/17.);
      float coverage=1.-smoothstep(-aa*.69,aa*.69,d);
      vec3 color=mix(base,lens,coverage);
      // Feathered specular edge, weighted toward opposite corners.
      float diagonal=dot(p/halfSize,vec2(.5));
      float light=.24+.25*smoothstep(.05,.83,abs(diagonal));
      float rim=1.-smoothstep(.12*s,.78*s+aa*.68,abs(d));
      color=mix(color,vec3(1.),clamp(light*rim*shine,0.,1.));
      pixel=vec4(color,1.);
    }`);
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    this.loc=Object.fromEntries('size center halfSize radius bend split shine softness viewScale viewOffset'.split(' ').map(key=>[key,gl.getUniformLocation(program,key)]));
    this.tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,this.tex);
    for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,axis,gl.CLAMP_TO_EDGE);
    for(const filter of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,filter,gl.LINEAR);
  }
  source(frame){
    const g=this.gl;
    g.bindTexture(g.TEXTURE_2D,this.tex);
    g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,frame);
    this.mipsReady=false;
    return this;
  }
  draw({size=[720,720],center=[360,360],halfSize=[141.5,194.5],radius=30,bend=1,split=.63,shine=1,softness=0,viewScale=[1,1],viewOffset=[0,0]}={}){
    const g=this.gl;
    if(softness>0&&!this.mipsReady){
      g.generateMipmap(g.TEXTURE_2D);
      this.mipsReady=true;
    }
    g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,softness>0?g.LINEAR_MIPMAP_LINEAR:g.LINEAR);
    g.viewport(0,0,g.drawingBufferWidth,g.drawingBufferHeight);
    for(const [k,v] of Object.entries({size,center,halfSize,viewScale,viewOffset}))g.uniform2fv(this.loc[k],v);
    for(const [k,v] of Object.entries({radius,bend,split,shine,softness}))g.uniform1f(this.loc[k],v);
    g.drawArrays(g.TRIANGLES,0,3);
  }
  dispose(){this.gl.deleteTexture(this.tex);this.gl.deleteProgram(this.program)}
}

// Hand-fitted title contours in a 3x upright local coordinate system.
const glyphs={
 C:'M193 87H169C166 57 144 36 112 36C74 36 51 64 51 105C51 149 74 175 112 175C145 175 166 153 171 121H195C190 166 158 196 112 196C60 196 27 158 27 105C27 53 60 16 112 16C157 16 190 44 193 87Z',
 l:'M218 20H240V192H218Z',
 a:'M274 106Q278 64 328 64Q380 64 380 111V192H359V176Q347 195 316 195Q268 195 268 156Q268 118 317 118H359V110Q359 83 327 83Q299 83 296 106ZM359 136H320Q290 136 290 156Q290 177 319 177Q359 177 359 140Z',
 r:'M413 68H434V86Q444 66 468 67H482V88H467Q435 88 435 123V192H413Z',
 i:'M499 20H531V48H499ZM504 68H526V192H504Z',
 t:'M0 68H29V34H51V68H87V86H51V161Q51 174 64 174H87V192H60Q29 192 29 163V86H0Z',
 y:'M647 68H670L706 171H709L745 68H768L718 207Q709 238 679 238H654V218H679Q694 218 698 204L702 192H690Z',
 D:'M37 20H91Q170 20 170 106Q170 192 91 192H37ZM60 40V172H90Q146 172 146 106Q146 40 90 40Z',
 e:'M312 137H211Q214 176 253 176Q281 176 290 153H312Q302 195 252 195Q189 195 189 130Q189 64 251 64Q312 64 312 130ZM212 119H290Q287 83 251 83Q218 83 212 119Z',
 p:'M338 68H359V85Q373 64 404 64C442 64 468 91 468 130C468 169 443 195 405 195Q375 195 360 175V238H338ZM359 130C359 159 377 176 403 176C429 176 446 158 446 130C446 102 429 83 403 83C377 83 359 101 359 130Z',
 h:'M0 20H22V87Q34 64 67 64Q115 64 115 117V192H93V119Q93 83 61 83Q22 83 22 127V192H0Z',
 E:'M37 20H149V40H60V92H137V112H60V172H149V192H37Z',
 c:'M290 114H268Q262 83 229 83Q189 83 189 130Q189 176 229 176Q261 176 268 145H290Q283 195 229 195Q167 195 167 130Q167 64 229 64Q282 64 290 114Z',
 o:'M458 130C458 91 485 64 523 64C562 64 588 91 588 130C588 169 562 195 523 195C485 195 458 169 458 130ZM480 130C480 158 497 176 523 176C549 176 566 158 566 130C566 102 549 83 523 83C497 83 480 102 480 130Z'
};
function titleArt(ctx,word){
  ctx.save();ctx.translate(312,188);ctx.rotate(Math.PI/2);ctx.scale(1/3,1/3);
  for(const char of word){
    const x=char==='h'?(word==='Echo'?317:588):char==='t'?(word==='Depth'?476:547):0;
    ctx.save();ctx.translate(x,0);ctx.fill(new Path2D(glyphs[char]),'evenodd');ctx.restore();
  }
  ctx.restore();
}
// Shared by the editor and the exported HTML component.
function paintType(ctx,design){
  const {center,halfSize,radius,heading,caption,vertical,color,visible}=design;
  const scale=ctx.canvas.width/720;
  ctx.setTransform(scale,0,0,scale,0,0);
  ctx.clearRect(0,0,720,720);
  if(!visible)return;
  const [w,h]=halfSize.map(v=>v*2);
  const margin=Math.min(w,h)*.104+Math.max(0,radius-Math.min(w,h)*.11)*.27;
  const areaW=w-margin*2,areaH=h-margin*2;
  const lines=caption?caption.split('\n').slice(0,4):[];
  ctx.save();
  ctx.translate(center[0]-w/2+margin,center[1]-h/2+margin);
  ctx.fillStyle=color;
  ctx.shadowColor='rgba(0,0,0,.32)';ctx.shadowBlur=3*scale;ctx.shadowOffsetY=scale/2;
  ctx.font='400 17px Arial, sans-serif';
  const capSize=Math.min(17*Math.min(w/283,h/389)**.48,areaH*.32/Math.max(1,lines.length)/1.24,
    areaW*17/Math.max(1,...lines.map(s=>ctx.measureText(s).width)));
  const leading=capSize*1.24;
  const topH=areaH-lines.length*leading-(lines.length?Math.min(26,areaH*.08):0);
  if(heading){
    ctx.save();
    if(vertical){
      const a=Math.min(areaW/83,topH/250,Math.min(w/283,h/389)**.5);
      if(['Clarity','Depth','Echo'].includes(heading)){
        ctx.scale(a,a);ctx.translate(-248,-195);titleArt(ctx,heading);
      }else{
        ctx.font='400 80px Arial, sans-serif';
        const m=ctx.measureText(heading);
        const k=Math.min(a,topH/(m.width+2));
        ctx.translate(59*k,0);ctx.rotate(Math.PI/2);ctx.scale(k,k);
        ctx.fillText(heading,0,0);
      }
    }else{
      ctx.font='400 80px Arial, sans-serif';
      const k=Math.min(areaW/(ctx.measureText(heading).width+2),topH/90);
      ctx.scale(k,k);ctx.fillText(heading,0,61);
    }
    ctx.restore();
  }
  ctx.shadowColor='rgba(0,0,0,.6)';ctx.shadowBlur=2*scale;
  ctx.font='400 '+capSize+'px Arial, sans-serif';
  lines.forEach((line,i)=>ctx.fillText(line,0,areaH-(lines.length-1-i)*leading-capSize*.14));
  ctx.restore();
}
// <liquid-glass> renders over its own image, with no external dependencies.
// Coordinates use a 720 x 720 design space. CSS controls the display size.
class GlassElement extends HTMLElement {
  static observedAttributes = [
    'src','x','y','width','height','radius','refraction','dispersion',
    'highlight','blur','heading','caption','color','direction','zoom','pan-x','pan-y'
  ];
  constructor(){
    super();
    this.attachShadow({mode:'open'}).innerHTML = `
      <style>
        :host{display:block;position:relative;aspect-ratio:1}
        canvas{position:absolute;inset:0;width:100%;height:100%;letter-spacing:normal}
      </style>
      <canvas width="1440" height="1440"></canvas>
      <canvas width="1440" height="1440"></canvas>`;
    const [background,labels]=this.shadowRoot.querySelectorAll('canvas');
    this.canvas=background;
    this.labels=labels.getContext('2d');
  }
  connectedCallback(){
    if(!this.renderer)this.renderer=new LiquidGlass(this.canvas);
    this.loadImage();
  }
  disconnectedCallback(){
    this.renderer?.dispose();
    this.renderer=null;
    this.image=null;
  }
  attributeChangedCallback(name){
    if(!this.renderer)return;
    if(name==='src')this.loadImage();
    else if(this.ready)this.render();
  }
  loadImage(){
    this.ready=false;
    const img=this.image=new Image();
    const src=this.getAttribute('src');
    if(!src)return;
    if(/^https?:/.test(new URL(src,document.baseURI).protocol))img.crossOrigin='anonymous';
    img.onload=()=>{
      if(img!==this.image||!this.renderer)return;
      this.renderer.source(img);
      this.ready=true;
      this.render();
      this.dispatchEvent(new Event('ready'));
    };
    img.onerror=()=>this.dispatchEvent(new Event('error'));
    img.src=src;
  }
  render(){
    const number=(key,fallback,min,max)=>{
      const value=parseFloat(this.getAttribute(key));
      return Number.isFinite(value)?Math.max(min,Math.min(max,value)):fallback;
    };
    const text=key=>this.getAttribute(key)||'';
    const heading=text('heading'), caption=text('caption');
    const scale=1/number('zoom',1,1,20);
    const ratio=this.image.naturalWidth/this.image.naturalHeight;
    const halfSize=[number('width',283,1,720)/2,number('height',389,1,720)/2];
    const opts={
      center:[number('x',360,0,720),number('y',360,0,720)],halfSize,
      radius:Math.min(...halfSize,number('radius',30,0,360)),
      bend:number('refraction',100,0,145)/100,
      split:number('dispersion',63,0,250)/100,
      shine:number('highlight',100,0,200)/100,
      softness:number('blur',0,0,24),
      viewScale:[scale*Math.min(1,1/ratio),scale*Math.min(1,ratio)],
      viewOffset:[number('pan-x',0,-.5,.5),number('pan-y',0,-.5,.5)],
      visible:!!(heading||caption),heading,caption,color:text('color')||'#ffffff',
      vertical:text('direction')!=='horizontal'
    };
    this.renderer.draw(opts);
    paintType(this.labels,opts);
  }
}
customElements.define('liquid-glass',GlassElement);
})();
