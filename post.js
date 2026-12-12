import * as THREE from 'three';
import {
  Fn, Loop, acesFilmicToneMapping, clamp, float, hash, luminance, mix, or, pass,
  perspectiveDepthToViewZ, rtt, screenCoordinate, screenSize, screenUV, select, smoothstep,
  sRGBTransferOETF, uniform, vec2, vec3, vec4
} from 'three/tsl';

// Six halving levels give the glow a wide, soft skirt without a separate upsample chain.
const LEVELS = 6;
const RAY_TAPS = 28;
const BLOOM_WEIGHTS = [.52, .56, .6, .6, .56, .5];

export function createPost(renderer, scene, camera) {
  const post = new THREE.PostProcessing(renderer);
  // The finishing pass below owns tone mapping and encoding so grading happens in display space.
  post.outputColorTransform = false;

  // The scene renders into a linear HDR target. Compatibility-mode WebGPU cannot multisample a
  // half-float target, so the frame is resolved by the edge-directed filter further down.
  const scenePass = pass(scene, camera);
  const sceneColor = scenePass.getTextureNode('output');
  const depthTexture = scenePass.getTextureNode('depth');
  const sceneTexel = uniform(new THREE.Vector2(1, 1));

  const exposure = uniform(1.08);
  const bloomStrength = uniform(.42);
  const bloomThreshold = uniform(1.9);
  const rayStrength = uniform(0);
  const rayCenter = uniform(new THREE.Vector2(.5, .5));
  const grainAmount = uniform(.016);
  const vignetteAmount = uniform(.4);
  const saturation = uniform(1.09);
  const contrast = uniform(.2);
  const aspect = uniform(1);
  const clock = uniform(0);

  // The sky dome never writes depth, so cleared depth marks sky for the light shafts.
  const skyAt = uvNode => smoothstep(380, 400,
    perspectiveDepthToViewZ(depthTexture.sample(uvNode).r, float(camera.near), float(camera.far)).negate());

  const brightAt = uvNode => {
    const c = sceneColor.sample(uvNode).rgb;
    return c.mul(smoothstep(bloomThreshold, bloomThreshold.add(1.5), luminance(c))).min(vec3(18, 18, 18));
  };
  // Dual-filter downsample: one centre tap and four diagonal taps on the source texel grid.
  const downsample = (sample, texel) => {
    const tap = (dx, dy) => sample(screenUV.add(vec2(dx, dy).mul(texel)));
    return tap(0, 0).mul(4).add(tap(-1, -1)).add(tap(1, -1)).add(tap(-1, 1)).add(tap(1, 1)).mul(.125);
  };

  const texels = [], levels = [];
  for (let i = 0; i < LEVELS; i++) {
    const texel = uniform(new THREE.Vector2(1, 1));
    const source = i === 0 ? brightAt : uvNode => levels[i - 1].sample(uvNode).rgb;
    const level = rtt(downsample(source, texel), 2, 2);
    // Nested RTT renders otherwise recompute all preceding levels (21 passes for 6 levels).
    // All levels read the same scene pass for the entire animation frame.
    level.updateBeforeType = THREE.NodeUpdateType.FRAME;
    texels.push(texel);
    levels.push(level);
  }
  let bloom = vec3(0, 0, 0);
  levels.forEach((level, i) => { bloom = bloom.add(level.sample(screenUV).rgb.mul(BLOOM_WEIGHTS[i])); });

  // Radial march from every pixel toward the light, gathering bright sky only.
  const rayAt = uvNode => {
    const c = sceneColor.sample(uvNode).rgb;
    return c.mul(skyAt(uvNode)).mul(smoothstep(.5, 2.1, luminance(c)));
  };
  const rays = Fn(() => {
    const p = screenUV.toVar();
    const step = rayCenter.sub(screenUV).mul(.94 / RAY_TAPS);
    const acc = vec3(0, 0, 0).toVar();
    const weight = float(1).toVar();
    Loop(RAY_TAPS, () => {
      acc.addAssign(rayAt(p).mul(weight));
      weight.mulAssign(.952);
      p.addAssign(step);
    });
    return acc.mul(1 / RAY_TAPS);
  })();
  const rayLevel = rtt(rays, 2, 2);

  // Console-style FXAA on the HDR buffer. Compressed luma keeps very bright glints from dominating.
  const edgeLuma = c => { const l = luminance(c); return l.div(l.add(1)); };
  const resolved = Fn(() => {
    const at = (dx, dy) => sceneColor.sample(screenUV.add(vec2(dx, dy).mul(sceneTexel))).rgb;
    const nw = at(-1, -1), ne = at(1, -1), sw = at(-1, 1), se = at(1, 1), centre = sceneColor.rgb;
    const lNW = edgeLuma(nw), lNE = edgeLuma(ne), lSW = edgeLuma(sw), lSE = edgeLuma(se), lM = edgeLuma(centre);
    const lMin = lNW.min(lNE).min(lSW).min(lSE).min(lM);
    const lMax = lNW.max(lNE).max(lSW).max(lSE).max(lM);
    const direction = vec2(
      lNW.add(lNE).sub(lSW).sub(lSE).negate(),
      lNW.add(lSW).sub(lNE).sub(lSE)
    );
    const reduce = lNW.add(lNE).add(lSW).add(lSE).mul(.03125).max(.0078125);
    const span = direction.mul(float(1).div(direction.x.abs().min(direction.y.abs()).add(reduce)))
      .clamp(-8, 8).mul(sceneTexel);
    const a = sceneColor.sample(screenUV.add(span.mul(-.1667))).rgb
      .add(sceneColor.sample(screenUV.add(span.mul(.1667))).rgb).mul(.5);
    const b = a.mul(.5).add(sceneColor.sample(screenUV.sub(span.mul(.5))).rgb
      .add(sceneColor.sample(screenUV.add(span.mul(.5))).rgb).mul(.25));
    const lB = edgeLuma(b);
    return select(or(lB.lessThan(lMin), lB.greaterThan(lMax)), a, b);
  })();

  const composite = Fn(() => {
    const centered = screenUV.sub(.5);
    const distance = vec2(centered.x.mul(aspect), centered.y).length();
    const hdr = resolved.add(bloom.mul(bloomStrength)).add(rayLevel.sample(screenUV).rgb.mul(rayStrength))
      .mul(mix(1, float(1).sub(smoothstep(.3, 1.2, distance)), vignetteAmount));
    const mapped = acesFilmicToneMapping(hdr, exposure);
    const luma = luminance(mapped);
    const graded = mix(vec3(luma, luma, luma), mapped, saturation)
      // Cool, slightly lifted shadows against warm highlights.
      .add(vec3(-.014, .003, .024).mul(float(1).sub(luma).pow(2)))
      .add(vec3(.022, .006, -.02).mul(luma.pow(2)));
    const clamped = clamp(graded, 0, 1);
    const curved = clamped.mul(clamped).mul(float(3).sub(clamped.mul(2)));
    const finished = mix(clamped, curved, contrast);
    const noise = hash(screenCoordinate.x.add(screenCoordinate.y.mul(screenSize.x)).add(clock.mul(911.7))).sub(.5);
    return vec4(sRGBTransferOETF(clamp(finished.add(noise.mul(grainAmount).mul(mix(.06,1,smoothstep(.01,.34,luminance(finished))))), 0, 1)), 1);
  })();
  post.outputNode = composite;

  function setSize(width, height) {
    aspect.value = width / height;
    sceneTexel.value.set(1 / width, 1 / height);
    let w = width, h = height;
    for (let i = 0; i < LEVELS; i++) {
      texels[i].value.set(1 / w, 1 / h);
      w = Math.max(2, Math.round(w / 2));
      h = Math.max(2, Math.round(h / 2));
      levels[i].setSize(w, h);
    }
    rayLevel.setSize(Math.max(2, Math.round(width / 4)), Math.max(2, Math.round(height / 4)));
  }

  return {
    post, setSize, render: () => post.render(),
    compile() {
      scenePass.renderTarget.samples = renderer.samples;
      return scenePass.compileAsync(renderer);
    },
    exposure, bloomStrength, bloomThreshold, rayStrength, rayCenter,
    grainAmount, vignetteAmount, saturation, contrast, clock,
    // The shaft march is the only optional stage, so it is skipped while no light is in view.
    setRays(active) { rayLevel.autoUpdate = active; }
  };
}
