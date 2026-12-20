import * as THREE from 'three';
import { PlanetTextureSet } from '../textures/ProceduralTextures';
import {
  PLANET_ATMO_FRAG,
  PLANET_ATMO_VERT,
  PLANET_CLOUDS_FRAG,
  PLANET_CLOUDS_VERT,
  PLANET_SURFACE_FRAG,
  PLANET_SURFACE_VERT
} from '../shaders/planetShaders';
import { QualityConfig, SimulationSnapshot } from '../types';

/**
 * Multi-layered physically inspired planetary entity:
 * 1. Deformable crust/ocean/city/magma surface sphere
 * 2. Counter-drifting volumetric-style cloud & steam mega-plume layer
 * 3. Raymarched Rayleigh & Mie atmospheric scattering halo shell
 */
export class EarthPlanet {
  public readonly group = new THREE.Group();
  public readonly surfaceMesh: THREE.Mesh;
  public readonly cloudsMesh: THREE.Mesh;
  public readonly atmoMesh: THREE.Mesh;

  private readonly surfaceMat: THREE.ShaderMaterial;
  private readonly cloudsMat: THREE.ShaderMaterial;
  private readonly atmoMat: THREE.ShaderMaterial;

  private readonly isPlanetA: boolean;
  private readonly invRotQuat = new THREE.Quaternion();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler();

  constructor(
    isPlanetA: boolean,
    textures: PlanetTextureSet,
    quality: QualityConfig,
    sunDir: THREE.Vector3
  ) {
    this.isPlanetA = isPlanetA;

    const geo = new THREE.SphereGeometry(1.0, quality.sphereSegmentsW, quality.sphereSegmentsH);
    const cloudGeo = new THREE.SphereGeometry(1.0, Math.floor(quality.sphereSegmentsW * 0.75), Math.floor(quality.sphereSegmentsH * 0.75));
    const atmoGeo = new THREE.SphereGeometry(1.0, 72, 48);

    const secondaryFlashes = [
      new THREE.Vector4(0, 1, 0, 0),
      new THREE.Vector4(0, 1, 0, 0),
      new THREE.Vector4(0, 1, 0, 0),
      new THREE.Vector4(0, 1, 0, 0)
    ];

    this.surfaceMat = new THREE.ShaderMaterial({
      vertexShader: PLANET_SURFACE_VERT,
      fragmentShader: PLANET_SURFACE_FRAG,
      transparent: !isPlanetA, // Planet B fades cleanly as it coalesces inside merged proto-planet A
      depthWrite: true,
      uniforms: {
        uAlbedoMap: { value: textures.albedoMap },
        uDataMap: { value: textures.dataMap },
        uNormalMap: { value: textures.normalMap },
        uCloudMap: { value: textures.cloudMap },
        uSunDir: { value: sunDir.clone().normalize() },
        uDirToOtherLocal: { value: new THREE.Vector3(1, 0, 0) },
        uImpactNormalLocal: { value: new THREE.Vector3(1, 0, 0) },
        uImpactPointWorld: { value: new THREE.Vector3() },
        uCompanionPosWorld: { value: new THREE.Vector3() },
        uTidalStretch: { value: 0 },
        uRocheFactor: { value: 0 },
        uRiftIntensity: { value: 0 },
        uImpactElapsed: { value: -50 },
        uImpactFlash: { value: 0 },
        uShockwaveAngle: { value: -0.25 },
        uMeltProgress: { value: 0 },
        uCoalescence: { value: 0 },
        uCoolingProgress: { value: 0 },
        uObliquity: { value: 0.3 },
        uTime: { value: 0 },
        uCloudOffset: { value: 0 },
        uOpacity: { value: 1 },
        uSecondaryFlashes: { value: secondaryFlashes },
        uSecondaryRadii: { value: [0.15, 0.15, 0.15, 0.15] }
      }
    });

    this.cloudsMat = new THREE.ShaderMaterial({
      vertexShader: PLANET_CLOUDS_VERT,
      fragmentShader: PLANET_CLOUDS_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uCloudMap: { value: textures.cloudMap },
        uDataMap: { value: textures.dataMap },
        uSunDir: { value: sunDir.clone().normalize() },
        uDirToOtherLocal: { value: new THREE.Vector3(1, 0, 0) },
        uImpactNormalLocal: { value: new THREE.Vector3(1, 0, 0) },
        uTidalStretch: { value: 0 },
        uRocheFactor: { value: 0 },
        uRiftIntensity: { value: 0 },
        uImpactElapsed: { value: -50 },
        uImpactFlash: { value: 0 },
        uShockwaveAngle: { value: -0.25 },
        uMeltProgress: { value: 0 },
        uCoalescence: { value: 0 },
        uObliquity: { value: 0.3 },
        uTime: { value: 0 },
        uCloudOffset: { value: 0 },
        uOpacity: { value: 1 }
      }
    });

    this.atmoMat = new THREE.ShaderMaterial({
      vertexShader: PLANET_ATMO_VERT,
      fragmentShader: PLANET_ATMO_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uDataMap: { value: textures.dataMap },
        uPlanetCenter: { value: new THREE.Vector3() },
        uPlanetRadius: { value: 1.0 },
        uSunDir: { value: sunDir.clone().normalize() },
        uDirToOtherLocal: { value: new THREE.Vector3(1, 0, 0) },
        uDirToOtherWorld: { value: new THREE.Vector3(1, 0, 0) },
        uImpactNormalLocal: { value: new THREE.Vector3(1, 0, 0) },
        uTidalStretch: { value: 0 },
        uRocheFactor: { value: 0 },
        uImpactElapsed: { value: -50 },
        uImpactFlash: { value: 0 },
        uShockwaveAngle: { value: -0.25 },
        uMeltProgress: { value: 0 },
        uCoalescence: { value: 0 },
        uCoolingProgress: { value: 0 },
        uObliquity: { value: 0.3 },
        uTime: { value: 0 },
        uOpacity: { value: 1 }
      }
    });

    this.surfaceMesh = new THREE.Mesh(geo, this.surfaceMat);
    this.cloudsMesh = new THREE.Mesh(cloudGeo, this.cloudsMat);
    this.atmoMesh = new THREE.Mesh(atmoGeo, this.atmoMat);

    this.surfaceMesh.renderOrder = 1;
    this.cloudsMesh.renderOrder = 2;
    this.atmoMesh.renderOrder = 3;

    this.group.add(this.surfaceMesh, this.cloudsMesh, this.atmoMesh);
  }

  public updateTextures(textures: PlanetTextureSet): void {
    this.surfaceMat.uniforms.uAlbedoMap.value = textures.albedoMap;
    this.surfaceMat.uniforms.uDataMap.value = textures.dataMap;
    this.surfaceMat.uniforms.uNormalMap.value = textures.normalMap;
    this.surfaceMat.uniforms.uCloudMap.value = textures.cloudMap;
    this.cloudsMat.uniforms.uCloudMap.value = textures.cloudMap;
    this.cloudsMat.uniforms.uDataMap.value = textures.dataMap;
    this.atmoMat.uniforms.uDataMap.value = textures.dataMap;
  }

  public update(snap: SimulationSnapshot, visualTime: number): void {
    const pos = this.isPlanetA ? snap.posA : snap.posB;
    const otherPos = this.isPlanetA ? snap.posB : snap.posA;
    const spin = this.isPlanetA ? snap.spinAngleA : snap.spinAngleB;
    const tilt = this.isPlanetA ? snap.axialTiltA : snap.axialTiltB;
    const scale = this.isPlanetA ? snap.radiusScaleA : snap.radiusScaleB;
    const opacity = this.isPlanetA ? 1.0 : snap.visibilityB;

    this.group.visible = opacity > 0.004;
    if (!this.group.visible) return;

    this.group.position.copy(pos);
    this.group.scale.setScalar(scale);

    // Tilt axial obliquity then spin around planetary axis (smoothly align spin axis with collision normal on merger)
    const effectiveTilt = tilt * (1.0 - snap.coalescence * 0.82);
    this.tmpEuler.set(effectiveTilt * 0.45, spin, effectiveTilt, 'ZXY');
    this.group.quaternion.setFromEuler(this.tmpEuler);
    this.invRotQuat.copy(this.group.quaternion).invert();

    // Transform world companion direction & impact site normal into planet local frame
    const dirWorld = this.isPlanetA ? snap.dirAToB : snap.dirBToA;
    const dirLocal = this.tmpVec.copy(dirWorld).applyQuaternion(this.invRotQuat).normalize().clone();

    const impNormWorld = this.isPlanetA ? snap.impactNormalA : snap.impactNormalB;
    const impNormLocal = this.tmpVec.copy(impNormWorld).applyQuaternion(this.invRotQuat).normalize().clone();

    const cloudOffset = visualTime * (this.isPlanetA ? 0.0055 : -0.0048);

    // Update Surface uniforms
    const su = this.surfaceMat.uniforms;
    su.uDirToOtherLocal.value.copy(dirLocal);
    su.uImpactNormalLocal.value.copy(impNormLocal);
    su.uImpactPointWorld.value.copy(snap.impactPointWorld);
    su.uCompanionPosWorld.value.copy(otherPos);
    su.uTidalStretch.value = snap.tidalStretch;
    su.uRocheFactor.value = snap.rocheFactor;
    su.uRiftIntensity.value = snap.riftIntensity;
    su.uImpactElapsed.value = snap.impactElapsed;
    su.uImpactFlash.value = snap.impactFlash;
    su.uShockwaveAngle.value = snap.shockwaveAngle;
    su.uMeltProgress.value = snap.meltProgress;
    su.uCoalescence.value = snap.coalescence;
    su.uCoolingProgress.value = snap.coolingProgress;
    su.uObliquity.value = snap.obliquityFactor;
    su.uTime.value = visualTime;
    su.uCloudOffset.value = cloudOffset;
    su.uOpacity.value = opacity;

    // Secondary impact flashes on merged molten proto-planet
    const flashes = su.uSecondaryFlashes.value as THREE.Vector4[];
    const radii = su.uSecondaryRadii.value as number[];
    for (let i = 0; i < 4; i++) {
      if (this.isPlanetA && i < snap.secondaryFlashes.length) {
        const f = snap.secondaryFlashes[i];
        const localDir = this.tmpVec.copy(f.position).applyQuaternion(this.invRotQuat).normalize();
        flashes[i].set(localDir.x, localDir.y, localDir.z, f.intensity);
        radii[i] = f.radius;
      } else {
        flashes[i].set(0, 1, 0, 0);
        radii[i] = 0.1;
      }
    }

    // Update Cloud uniforms
    const cu = this.cloudsMat.uniforms;
    cu.uDirToOtherLocal.value.copy(dirLocal);
    cu.uImpactNormalLocal.value.copy(impNormLocal);
    cu.uTidalStretch.value = snap.tidalStretch;
    cu.uRocheFactor.value = snap.rocheFactor;
    cu.uRiftIntensity.value = snap.riftIntensity;
    cu.uImpactElapsed.value = snap.impactElapsed;
    cu.uImpactFlash.value = snap.impactFlash;
    cu.uShockwaveAngle.value = snap.shockwaveAngle;
    cu.uMeltProgress.value = snap.meltProgress;
    cu.uCoalescence.value = snap.coalescence;
    cu.uObliquity.value = snap.obliquityFactor;
    cu.uTime.value = visualTime;
    cu.uCloudOffset.value = cloudOffset;
    cu.uOpacity.value = opacity;

    // Update Atmosphere uniforms
    const au = this.atmoMat.uniforms;
    au.uPlanetCenter.value.copy(pos);
    au.uPlanetRadius.value = scale;
    au.uDirToOtherLocal.value.copy(dirLocal);
    au.uDirToOtherWorld.value.copy(dirWorld);
    au.uImpactNormalLocal.value.copy(impNormLocal);
    au.uTidalStretch.value = snap.tidalStretch;
    au.uRocheFactor.value = snap.rocheFactor;
    au.uImpactElapsed.value = snap.impactElapsed;
    au.uImpactFlash.value = snap.impactFlash;
    au.uShockwaveAngle.value = snap.shockwaveAngle;
    au.uMeltProgress.value = snap.meltProgress;
    au.uCoalescence.value = snap.coalescence;
    au.uCoolingProgress.value = snap.coolingProgress;
    au.uObliquity.value = snap.obliquityFactor;
    au.uTime.value = visualTime;
    au.uOpacity.value = opacity;
  }

  public dispose(): void {
    this.surfaceMesh.geometry.dispose();
    this.cloudsMesh.geometry.dispose();
    this.atmoMesh.geometry.dispose();
    this.surfaceMat.dispose();
    this.cloudsMat.dispose();
    this.atmoMat.dispose();
  }
}
