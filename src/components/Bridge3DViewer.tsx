import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  Eye,
  RotateCcw,
  WifiOff,
  X,
} from 'lucide-react';
import type { BridgeSnapshot, DeviceId } from '../domain/types';
import { DEVICE_IDS } from '../domain/bridgeEngine';
import { BRIDGE_STATUS_META, NodeStatusIndicator } from './StatusVisuals';

interface Bridge3DViewerProps {
  snapshot: BridgeSnapshot;
  heightClass?: string;
}

type CameraPreset = 'perspective' | 'side' | 'top';

const CAMERA_PRESETS: Record<
  CameraPreset,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  perspective: { pos: [24, 10.8, 28], target: [0, 2.8, 0] },
  side: { pos: [0, 4.4, 34], target: [0, 2.6, 0] },
  top: { pos: [0, 38, 8], target: [0, 1.5, 0] },
};

const SPAN_LEN = 40;
const DECK_WIDTH = 9.2;
const DECK_BASE_Y = 5.4;
const DECK_SEGMENTS = 16; // Smooth elastic curve across 40 m with instanced batching (~95% fewer draw calls)

// Reusable math scratches at module scope (zero GC inside render loop)
const _targetColor = new THREE.Color();
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();
const _rayMouse = new THREE.Vector2();
const _instDummy = new THREE.Object3D();

function createAsphaltTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#334155';
  ctx.fillRect(0, 0, 256, 128);

  for (let i = 0; i < 600; i += 1) {
    const x = (i * 47) % 256;
    const y = (i * 89) % 128;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.12)';
    ctx.fillRect(x, y, 2, 2);
  }

  // White edge lines
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(0, 9, 256, 3);
  ctx.fillRect(0, 116, 256, 3);

  // Dashed yellow centerline (Indonesian 2-lane arterial marking)
  ctx.fillStyle = '#FACC15';
  for (let x = 8; x < 256; x += 32) {
    ctx.fillRect(x, 62, 17, 4);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(4, 1);
  tex.anisotropy = Math.min(4, maxAnisotropy);
  return tex;
}

function createConcreteBumpTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 128, 128);

  for (let i = 0; i < 650; i += 1) {
    const x = (i * 37) % 128;
    const y = (i * 61) % 128;
    const shade = 110 + ((i * 29) % 45);
    ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctx.fillRect(x, y, 2, 2);
  }

  ctx.strokeStyle = 'rgba(70,70,70,0.4)';
  ctx.lineWidth = 1;
  for (let y = 16; y < 128; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(128, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.anisotropy = Math.min(4, maxAnisotropy);
  return tex;
}

function createWaterBumpTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 128, 128);

  for (let y = 0; y < 128; y += 4) {
    for (let x = 0; x < 128; x += 10) {
      const val = Math.round(128 + 38 * Math.sin(x * 0.22 + y * 0.45));
      ctx.fillStyle = `rgb(${val},${val},${val})`;
      ctx.fillRect(x, y, 8, 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 8);
  tex.anisotropy = Math.min(4, maxAnisotropy);
  return tex;
}

// Compute smooth elastic beam deflection (meters, visually magnified) at u in [0..1]
function computeBeamDeflectionY(
  u: number,
  d1Mm: number,
  d2Mm: number,
  d3Mm: number,
  isOffline: boolean
): number {
  if (isOffline) return 0;
  const w1 = Math.exp(-Math.pow((u - 0.25) / 0.22, 2));
  const w2 = Math.exp(-Math.pow((u - 0.5) / 0.24, 2));
  const w3 = Math.exp(-Math.pow((u - 0.75) / 0.22, 2));
  const weightedMm = (d1Mm * w1 + d2Mm * w2 + d3Mm * w3) / Math.max(0.001, w1 + w2 + w3);
  const boundaryEnvelope = Math.sin(Math.PI * Math.max(0, Math.min(1, u)));
  const magnifiedMeters = (weightedMm / 1000) * 28 * boundaryEnvelope;
  return -Math.min(2.2, Math.max(0, magnifiedMeters));
}

function Bridge3DViewerInner({ snapshot, heightClass = 'h-[430px]' }: Bridge3DViewerProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const snapshotRef = useRef<BridgeSnapshot>(snapshot);
  const cameraPresetRef = useRef<CameraPreset | null>(null);
  const focusNodeRef = useRef<DeviceId | null>(null);
  const requestRenderRef = useRef<(() => void) | null>(null);

  const [selectedNode, setSelectedNode] = useState<DeviceId | null>('ESP32-02');
  const [dockExpanded, setDockExpanded] = useState(true);
  const [activePreset, setActivePreset] = useState<CameraPreset>('perspective');
  const [webglFallback, setWebglFallback] = useState(false);

  // Sync latest snapshot into ref without tearing down WebGL context
  useEffect(() => {
    snapshotRef.current = snapshot;
    requestRenderRef.current?.();
  }, [snapshot]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'default',
      });
    } catch {
      setWebglFallback(true);
      return;
    }

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(280, container.clientHeight);

    renderer.setSize(width, height);
    // Cap pixelRatio at 1.5 for crisp visuals at ~44% less GPU fill-rate than 2x
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglFallback(true);
    };
    const handleContextRestored = () => {
      setWebglFallback(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    const skyColor = new THREE.Color(0xe6eff7);
    scene.background = skyColor;
    scene.fog = new THREE.FogExp2(0xe6eff7, 0.0085);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTexture = pmremGenerator.fromScene(roomEnv, 0.04).texture;
    scene.environment = envTexture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.2, 260);
    camera.position.set(...CAMERA_PRESETS.perspective.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.perspective.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 12;
    controls.maxDistance = 78;
    controls.maxPolarAngle = Math.PI / 2 - 0.06;
    controls.update();

    // 3-point outdoor daylight rig
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x64748b, 0.9);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfff5e4, 1.85);
    sunLight.position.set(28, 36, 22);
    if (!isSoftwareGl) {
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(512, 512);
      sunLight.shadow.camera.left = -32;
      sunLight.shadow.camera.right = 32;
      sunLight.shadow.camera.top = 20;
      sunLight.shadow.camera.bottom = -20;
      sunLight.shadow.camera.near = 6;
      sunLight.shadow.camera.far = 96;
      sunLight.shadow.bias = -0.0006;
      sunLight.shadow.normalBias = 0.025;
    }
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0xbae6fd, 0.55);
    rimLight.position.set(-24, 14, -20);
    scene.add(rimLight);

    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    const asphaltTex = createAsphaltTexture(maxAnisotropy);
    const concreteBump = createConcreteBumpTexture(maxAnisotropy);
    const waterBump = createWaterBumpTexture(maxAnisotropy);

    // --- Shared Materials ---
    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.82,
      metalness: 0.05,
      bumpMap: concreteBump,
      bumpScale: 0.06,
    });
    const darkConcreteMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.88,
      metalness: 0.05,
      bumpMap: concreteBump,
      bumpScale: 0.08,
    });
    const bearingPadMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.92,
      metalness: 0.05,
    });
    const railingMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.32,
      metalness: 0.72,
    });
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: asphaltTex,
      roughness: 0.86,
      metalness: 0.04,
    });
    const statusDeckMat = new THREE.MeshStandardMaterial({
      color: 0x16a34a,
      roughness: 0.45,
      metalness: 0.12,
    });
    const girderMat = new THREE.MeshStandardMaterial({
      color: 0xb8c4d0,
      roughness: 0.74,
      metalness: 0.08,
      bumpMap: concreteBump,
      bumpScale: 0.04,
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x2b6f8c,
      roughness: 0.24,
      metalness: 0.18,
      bumpMap: waterBump,
      bumpScale: 0.09,
    });
    const bankMat = new THREE.MeshStandardMaterial({
      color: 0x6b8e63,
      roughness: 0.92,
      metalness: 0.02,
    });
    const soilMat = new THREE.MeshStandardMaterial({
      color: 0x8c7b65,
      roughness: 0.94,
      metalness: 0.02,
    });

    // --- 1. Sungai Brantas River & Natural Embankments ---
    const riverPlane = new THREE.Mesh(new THREE.PlaneGeometry(240, 220), waterMat);
    riverPlane.rotation.x = -Math.PI / 2;
    riverPlane.position.y = 0;
    riverPlane.receiveShadow = true;
    scene.add(riverPlane);

    const upperBankGeo = new THREE.BoxGeometry(65, 5.1, 180);
    const slopeGeo = new THREE.BoxGeometry(6.8, 5.2, 180);
    const approachRoadGeo = new THREE.BoxGeometry(60, 0.22, DECK_WIDTH - 1.2);
    const abutmentStemGeo = new THREE.BoxGeometry(3.2, 5.6, DECK_WIDTH + 1.2);
    const abutmentSeatGeo = new THREE.BoxGeometry(2.0, 0.7, DECK_WIDTH + 0.8);
    const wingWallGeo = new THREE.BoxGeometry(4.4, 4.4, 0.65);

    for (const side of [-1, 1]) {
      const bankGroup = new THREE.Group();
      const upperBank = new THREE.Mesh(upperBankGeo, bankMat);
      upperBank.position.set(side * (SPAN_LEN / 2 + 34), 2.35, 0);
      upperBank.receiveShadow = true;
      bankGroup.add(upperBank);

      const slope = new THREE.Mesh(slopeGeo, soilMat);
      slope.position.set(side * (SPAN_LEN / 2 + 2.8), 1.85, 0);
      slope.rotation.z = side * 0.44;
      slope.receiveShadow = true;
      bankGroup.add(slope);

      const approachRoad = new THREE.Mesh(approachRoadGeo, roadMat);
      approachRoad.position.set(side * (SPAN_LEN / 2 + 32), DECK_BASE_Y + 0.03, 0);
      approachRoad.receiveShadow = true;
      bankGroup.add(approachRoad);

      // Abutment with wing walls
      const stem = new THREE.Mesh(abutmentStemGeo, darkConcreteMat);
      stem.position.set(side * (SPAN_LEN / 2 + 1.2), 2.5, 0);
      stem.castShadow = true;
      stem.receiveShadow = true;
      bankGroup.add(stem);

      const seat = new THREE.Mesh(abutmentSeatGeo, concreteMat);
      seat.position.set(side * (SPAN_LEN / 2 + 0.3), DECK_BASE_Y - 1.55, 0);
      bankGroup.add(seat);

      for (const zSide of [-1, 1]) {
        const wing = new THREE.Mesh(wingWallGeo, darkConcreteMat);
        wing.position.set(side * (SPAN_LEN / 2 + 3.2), 2.8, zSide * (DECK_WIDTH / 2 + 0.7));
        bankGroup.add(wing);
      }

      scene.add(bankGroup);
    }

    // --- 2. Reinforced Concrete River Piers (Pilar) + Instanced Bearing Pads ---
    const pierPositionsX = [-12.5, 12.5];
    const footingGeo = new THREE.BoxGeometry(2.6, 1.3, DECK_WIDTH + 0.8);
    const pierColGeo = new THREE.CylinderGeometry(0.72, 0.82, 3.2, 14);
    const pierCapGeo = new THREE.BoxGeometry(1.75, 0.85, DECK_WIDTH + 0.5);
    const bearingPadGeo = new THREE.BoxGeometry(0.6, 0.22, 0.55);

    const bearingPadsInst = new THREE.InstancedMesh(bearingPadGeo, bearingPadMat, 10);
    let padIdx = 0;

    for (const px of pierPositionsX) {
      const pierGroup = new THREE.Group();
      const footing = new THREE.Mesh(footingGeo, darkConcreteMat);
      footing.position.set(px, 0.35, 0);
      footing.castShadow = true;
      footing.receiveShadow = true;
      pierGroup.add(footing);

      for (const zPos of [-2.8, 2.8]) {
        const col = new THREE.Mesh(pierColGeo, concreteMat);
        col.position.set(px, 2.3, zPos);
        col.castShadow = true;
        col.receiveShadow = true;
        pierGroup.add(col);
      }

      const cap = new THREE.Mesh(pierCapGeo, concreteMat);
      cap.position.set(px, 4.0, 0);
      cap.castShadow = true;
      pierGroup.add(cap);

      for (let g = -2; g <= 2; g += 1) {
        _instDummy.position.set(px, 4.52, g * 1.85);
        _instDummy.rotation.set(0, 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        bearingPadsInst.setMatrixAt(padIdx++, _instDummy.matrix);
      }

      scene.add(pierGroup);
    }
    bearingPadsInst.instanceMatrix.needsUpdate = true;
    scene.add(bearingPadsInst);

    // --- 3. Instanced Flexible PCI Girder Superstructure & Bridge Deck (8 draw calls total!) ---
    const sliceLen = SPAN_LEN / DECK_SEGMENTS;

    const iShape = new THREE.Shape();
    iShape.moveTo(-0.28, -0.58);
    iShape.lineTo(0.28, -0.58);
    iShape.lineTo(0.28, -0.4);
    iShape.lineTo(0.11, -0.28);
    iShape.lineTo(0.11, 0.32);
    iShape.lineTo(0.26, 0.44);
    iShape.lineTo(0.26, 0.58);
    iShape.lineTo(-0.26, 0.58);
    iShape.lineTo(-0.26, 0.44);
    iShape.lineTo(-0.11, 0.32);
    iShape.lineTo(-0.11, -0.28);
    iShape.lineTo(-0.28, -0.4);
    iShape.closePath();

    const girderSliceGeo = new THREE.ExtrudeGeometry(iShape, {
      depth: sliceLen + 0.05,
      bevelEnabled: false,
      steps: 1,
    });
    girderSliceGeo.rotateY(Math.PI / 2);
    girderSliceGeo.translate(-(sliceLen + 0.05) / 2, 0, 0);

    const slabGeo = new THREE.BoxGeometry(sliceLen + 0.04, 0.36, DECK_WIDTH);
    const roadSliceGeo = new THREE.BoxGeometry(sliceLen + 0.04, 0.06, DECK_WIDTH - 1.5);
    const statusStripGeo = new THREE.BoxGeometry(sliceLen + 0.04, 0.22, 0.28);
    const curbGeo = new THREE.BoxGeometry(sliceLen + 0.04, 0.32, 0.72);
    const railTopGeo = new THREE.BoxGeometry(sliceLen + 0.05, 0.09, 0.09);
    const railPostGeo = new THREE.BoxGeometry(0.1, 0.92, 0.1);
    const diaphragmGeo = new THREE.BoxGeometry(0.26, 0.9, DECK_WIDTH - 1.4);

    const slabInst = new THREE.InstancedMesh(slabGeo, concreteMat, DECK_SEGMENTS);
    slabInst.castShadow = true;
    slabInst.receiveShadow = true;

    const roadInst = new THREE.InstancedMesh(roadSliceGeo, roadMat, DECK_SEGMENTS);
    roadInst.receiveShadow = true;

    const curbInst = new THREE.InstancedMesh(curbGeo, concreteMat, DECK_SEGMENTS * 2);
    const statusStripInst = new THREE.InstancedMesh(statusStripGeo, statusDeckMat, DECK_SEGMENTS * 2);
    const railInst = new THREE.InstancedMesh(railTopGeo, railingMat, DECK_SEGMENTS * 4);
    const postInst = new THREE.InstancedMesh(railPostGeo, railingMat, DECK_SEGMENTS * 2);

    const girderInst = new THREE.InstancedMesh(girderSliceGeo, girderMat, DECK_SEGMENTS * 5);
    girderInst.castShadow = true;

    const diaphragmSlices = [0, 4, 8, 12, DECK_SEGMENTS - 1];
    const diaphragmInst = new THREE.InstancedMesh(diaphragmGeo, darkConcreteMat, diaphragmSlices.length);

    scene.add(slabInst, roadInst, curbInst, statusStripInst, railInst, postInst, girderInst, diaphragmInst);

    const sliceMeta = Array.from({ length: DECK_SEGMENTS }, (_, i) => {
      const u = (i + 0.5) / DECK_SEGMENTS;
      return { i, u, x: -SPAN_LEN / 2 + u * SPAN_LEN };
    });

    function updateDeckInstances(d1: number, d2: number, d3: number, isOffline: boolean): void {
      let curbIdx = 0;
      let stripIdx = 0;
      let railIdx = 0;
      let postIdx = 0;
      let girderIdx = 0;
      let diaphIdx = 0;

      _instDummy.rotation.set(0, 0, 0);
      _instDummy.scale.set(1, 1, 1);

      for (const sm of sliceMeta) {
        const yBase = DECK_BASE_Y + computeBeamDeflectionY(sm.u, d1, d2, d3, isOffline);

        // Slab
        _instDummy.position.set(sm.x, yBase - 0.18, 0);
        _instDummy.updateMatrix();
        slabInst.setMatrixAt(sm.i, _instDummy.matrix);

        // Asphalt wearing course
        _instDummy.position.set(sm.x, yBase + 0.03, 0);
        _instDummy.updateMatrix();
        roadInst.setMatrixAt(sm.i, _instDummy.matrix);

        // Curbs, dynamic status color edge strips, guardrails & posts on both sides
        for (const zSide of [-1, 1]) {
          _instDummy.position.set(sm.x, yBase + 0.14, zSide * (DECK_WIDTH / 2 - 0.36));
          _instDummy.updateMatrix();
          curbInst.setMatrixAt(curbIdx++, _instDummy.matrix);

          _instDummy.position.set(sm.x, yBase - 0.18, zSide * (DECK_WIDTH / 2 + 0.08));
          _instDummy.updateMatrix();
          statusStripInst.setMatrixAt(stripIdx++, _instDummy.matrix);

          const railZ = zSide * (DECK_WIDTH / 2 - 0.12);
          _instDummy.position.set(sm.x, yBase + 1.05, railZ);
          _instDummy.updateMatrix();
          railInst.setMatrixAt(railIdx++, _instDummy.matrix);

          _instDummy.position.set(sm.x, yBase + 0.68, railZ);
          _instDummy.updateMatrix();
          railInst.setMatrixAt(railIdx++, _instDummy.matrix);

          _instDummy.position.set(sm.x, yBase + 0.62, railZ);
          _instDummy.updateMatrix();
          postInst.setMatrixAt(postIdx++, _instDummy.matrix);
        }

        // 5 PCI I-Girders underneath slab
        for (let g = -2; g <= 2; g += 1) {
          _instDummy.position.set(sm.x, yBase - 0.92, g * 1.85);
          _instDummy.updateMatrix();
          girderInst.setMatrixAt(girderIdx++, _instDummy.matrix);
        }

        // Transverse diaphragms
        if (diaphragmSlices.includes(sm.i)) {
          _instDummy.position.set(sm.x, yBase - 0.9, 0);
          _instDummy.updateMatrix();
          diaphragmInst.setMatrixAt(diaphIdx++, _instDummy.matrix);
        }
      }

      slabInst.instanceMatrix.needsUpdate = true;
      roadInst.instanceMatrix.needsUpdate = true;
      curbInst.instanceMatrix.needsUpdate = true;
      statusStripInst.instanceMatrix.needsUpdate = true;
      railInst.instanceMatrix.needsUpdate = true;
      postInst.instanceMatrix.needsUpdate = true;
      girderInst.instanceMatrix.needsUpdate = true;
      diaphragmInst.instanceMatrix.needsUpdate = true;
    }

    // --- 4. Three Clickable ESP32 Sensor Node Assemblies (1/4, 1/2, 3/4 Span) ---
    interface SensorVisual {
      deviceId: DeviceId;
      u: number;
      group: THREE.Group;
      beaconMat: THREE.MeshStandardMaterial;
      ringMat: THREE.MeshStandardMaterial;
    }

    const sensorVisuals: SensorVisual[] = [];
    const clickableProxies: THREE.Object3D[] = [];

    const sensorConfigs: Array<{ id: DeviceId; u: number }> = [
      { id: 'ESP32-01', u: 0.25 },
      { id: 'ESP32-02', u: 0.5 },
      { id: 'ESP32-03', u: 0.75 },
    ];

    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.35,
      metalness: 0.6,
    });
    const mastGeo = new THREE.CylinderGeometry(0.08, 0.1, 1.55, 10);
    const boxGeo = new THREE.BoxGeometry(0.68, 0.44, 0.46);
    const beaconGeo = new THREE.SphereGeometry(0.32, 14, 12);
    const ringGeo = new THREE.TorusGeometry(0.55, 0.06, 8, 20);
    const proxyGeo = new THREE.SphereGeometry(1.45, 8, 8);
    const proxyMat = new THREE.MeshBasicMaterial({ visible: false });

    for (const cfg of sensorConfigs) {
      const x = -SPAN_LEN / 2 + cfg.u * SPAN_LEN;
      const sensorGroup = new THREE.Group();
      sensorGroup.position.set(x, DECK_BASE_Y + 0.3, DECK_WIDTH / 2 + 0.15);

      const mast = new THREE.Mesh(mastGeo, railingMat);
      mast.position.y = 0.75;
      sensorGroup.add(mast);

      const box = new THREE.Mesh(boxGeo, housingMat);
      box.position.y = 1.5;
      sensorGroup.add(box);

      const beaconMat = new THREE.MeshStandardMaterial({
        color: 0x16a34a,
        emissive: 0x16a34a,
        emissiveIntensity: 0.35,
        roughness: 0.2,
        metalness: 0.1,
      });
      const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.y = 2.02;
      sensorGroup.add(beacon);

      const ringMat = new THREE.MeshStandardMaterial({
        color: 0x0ea5e9,
        roughness: 0.3,
        metalness: 0.4,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 2.02;
      sensorGroup.add(ring);

      const proxy = new THREE.Mesh(proxyGeo, proxyMat);
      proxy.position.y = 1.75;
      proxy.layers.set(1);
      proxy.userData.deviceId = cfg.id;
      sensorGroup.add(proxy);
      clickableProxies.push(proxy);

      scene.add(sensorGroup);
      sensorVisuals.push({
        deviceId: cfg.id,
        u: cfg.u,
        group: sensorGroup,
        beaconMat,
        ringMat,
      });
    }

    // --- Raycasting for Clicking 3D Sensor Markers ---
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);

    let pointerDownX = 0;
    let pointerDownY = 0;
    const onPointerDown = (e: PointerEvent) => {
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
      if (dist > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      _rayMouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _rayMouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(_rayMouse, camera);
      const hits = raycaster.intersectObjects(clickableProxies, false);
      if (hits.length > 0) {
        const hitId = hits[0].object.userData.deviceId as DeviceId | undefined;
        if (hitId) {
          setSelectedNode(hitId);
          focusNodeRef.current = hitId;
          requestRender();
        }
      }
    };

    let lastHoverCheck = 0;
    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverCheck < 80) return;
      lastHoverCheck = now;
      const rect = renderer.domElement.getBoundingClientRect();
      _rayMouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _rayMouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(_rayMouse, camera);
      const hits = raycaster.intersectObjects(clickableProxies, false);
      renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointermove', onPointerMove);

    let isUserInteracting = false;
    const onControlsStart = () => {
      isUserInteracting = true;
      cameraPresetRef.current = null;
      focusNodeRef.current = null;
    };
    const onControlsEnd = () => {
      isUserInteracting = false;
    };
    const onControlsChange = () => {
      requestRender();
    };
    controls.addEventListener('start', onControlsStart);
    controls.addEventListener('end', onControlsEnd);
    controls.addEventListener('change', onControlsChange);

    // --- Visibility & Viewport Pause (0% GPU/CPU when scrolled away or tab hidden) ---
    let isInViewport = true;
    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        const visible = entries[0]?.isIntersecting ?? true;
        isInViewport = visible;
        if (visible && !document.hidden) {
          requestRender();
        }
      },
      { threshold: 0.05 }
    );
    intersectionObserver.observe(container);

    const onVisibilityChange = () => {
      if (!document.hidden && isInViewport) {
        requestRender();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // --- Smoothed Deflection & Smart Paced Render Scheduler ---
    let currentD1 = snapshotRef.current.nodes['ESP32-01'].deflectionMm;
    let currentD2 = snapshotRef.current.nodes['ESP32-02'].deflectionMm;
    let currentD3 = snapshotRef.current.nodes['ESP32-03'].deflectionMm;
    let lastDeckD1 = -999;
    let lastDeckD2 = -999;
    let lastDeckD3 = -999;
    let lastOfflineFlag = false;

    let lastTime = performance.now();
    let frameId = 0;
    let paceTimer = 0;
    let disposed = false;
    let renderBusy = false;
    let renderDirty = false;

    // Initial deck matrix fill
    updateDeckInstances(
      currentD1,
      currentD2,
      currentD3,
      snapshotRef.current.status === 'SENSOR OFFLINE'
    );

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          paceTimer = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          paceTimer = window.setTimeout(cb, 90);
        }
      };
      paceTimer = window.setTimeout(poll, 5);
    }

    function updateScene(dt: number): { needsFollowUp: boolean; activeInteraction: boolean } {
      const snap = snapshotRef.current;
      const isTotalOffline = snap.status === 'SENSOR OFFLINE';

      const targetD1 =
        snap.nodes['ESP32-01'].online || snap.simulation.active
          ? snap.nodes['ESP32-01'].deflectionMm
          : 0;
      const targetD2 =
        snap.nodes['ESP32-02'].online || snap.simulation.active
          ? snap.nodes['ESP32-02'].deflectionMm
          : 0;
      const targetD3 =
        snap.nodes['ESP32-03'].online || snap.simulation.active
          ? snap.nodes['ESP32-03'].deflectionMm
          : 0;

      currentD1 = THREE.MathUtils.damp(currentD1, targetD1, 7, dt);
      currentD2 = THREE.MathUtils.damp(currentD2, targetD2, 7, dt);
      currentD3 = THREE.MathUtils.damp(currentD3, targetD3, 7, dt);

      const stillMovingDeflection =
        Math.abs(currentD1 - targetD1) > 0.15 ||
        Math.abs(currentD2 - targetD2) > 0.15 ||
        Math.abs(currentD3 - targetD3) > 0.15;

      // Only rebuild instanced deck matrices when deflection actually moved
      if (
        Math.abs(currentD1 - lastDeckD1) > 0.04 ||
        Math.abs(currentD2 - lastDeckD2) > 0.04 ||
        Math.abs(currentD3 - lastDeckD3) > 0.04 ||
        isTotalOffline !== lastOfflineFlag
      ) {
        updateDeckInstances(currentD1, currentD2, currentD3, isTotalOffline);
        lastDeckD1 = currentD1;
        lastDeckD2 = currentD2;
        lastDeckD3 = currentD3;
        lastOfflineFlag = isTotalOffline;
      }

      const statusHex = BRIDGE_STATUS_META[snap.status].deckHex;
      _targetColor.setHex(statusHex);
      statusDeckMat.color.lerp(_targetColor, Math.min(1, dt * 10));

      for (const sv of sensorVisuals) {
        const node = snap.nodes[sv.deviceId];
        const sagY = computeBeamDeflectionY(sv.u, currentD1, currentD2, currentD3, isTotalOffline);
        sv.group.position.y = DECK_BASE_Y + 0.3 + sagY;

        const nodeHex =
          !node.online && !snap.simulation.active
            ? 0x64748b
            : node.nodeStatus === 'BAHAYA'
              ? 0xdc2626
              : node.nodeStatus === 'WASPADA'
                ? 0xd97706
                : 0x16a34a;
        sv.beaconMat.color.setHex(nodeHex);
        sv.beaconMat.emissive.setHex(nodeHex);
        sv.ringMat.color.setHex(focusNodeRef.current === sv.deviceId ? 0x0284c7 : 0x94a3b8);
      }

      let stillMovingCam = false;
      if (cameraPresetRef.current) {
        const p = CAMERA_PRESETS[cameraPresetRef.current];
        _camGoalPos.set(...p.pos);
        _camGoalTarget.set(...p.target);
        camera.position.lerp(_camGoalPos, Math.min(1, dt * 8));
        controls.target.lerp(_camGoalTarget, Math.min(1, dt * 8));
        if (
          camera.position.distanceTo(_camGoalPos) < 0.18 &&
          controls.target.distanceTo(_camGoalTarget) < 0.12
        ) {
          camera.position.copy(_camGoalPos);
          controls.target.copy(_camGoalTarget);
          cameraPresetRef.current = null;
        } else {
          stillMovingCam = true;
        }
      }

      controls.update();
      return {
        needsFollowUp: stillMovingDeflection || stillMovingCam,
        activeInteraction: isUserInteracting || stillMovingCam,
      };
    }

    function requestRender() {
      if (disposed || !isInViewport || document.hidden) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min(0.1, Math.max(0.016, (now - lastTime) / 1000));
        lastTime = now;

        const { needsFollowUp, activeInteraction } = updateScene(dt);
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (!disposed && isInViewport && !document.hidden && (renderDirty || needsFollowUp)) {
            if (activeInteraction || renderDirty) {
              requestRender();
            } else {
              // Pace passive deflection damping to ~25 FPS to keep laptop/mobile cool & snappy
              paceTimer = window.setTimeout(requestRender, 40);
            }
          }
        };

        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    requestRenderRef.current = requestRender;
    requestRender();

    const resizeObserver = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = Math.max(280, container.clientWidth);
      const h = Math.max(240, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      requestRenderRef.current = null;
      cancelAnimationFrame(frameId);
      clearTimeout(paceTimer);
      intersectionObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlsStart);
      controls.removeEventListener('end', onControlsEnd);
      controls.removeEventListener('change', onControlsChange);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      asphaltTex.dispose();
      concreteBump.dispose();
      waterBump.dispose();
      envTexture.dispose();

      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
          geometries.add(obj.geometry);
          if (Array.isArray(obj.material)) obj.material.forEach((m) => materials.add(m));
          else materials.add(obj.material);
        }
      });
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      renderer.dispose();
    };
  }, []);

  const handlePresetClick = (preset: CameraPreset) => {
    setActivePreset(preset);
    cameraPresetRef.current = preset;
    requestRenderRef.current?.();
  };

  const handleSelectSensor = (id: DeviceId) => {
    setSelectedNode(id);
    focusNodeRef.current = id;
    requestRenderRef.current?.();
  };

  const inspectedNode = selectedNode ? snapshot.nodes[selectedNode] : null;
  const statusMeta = BRIDGE_STATUS_META[snapshot.status];

  const renderSensorDetails = () => {
    if (!inspectedNode) return null;
    return (
      <>
        <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100">
          <div>
            <div className="text-xs font-semibold text-slate-900 font-mono">
              {inspectedNode.deviceId}
            </div>
            <div className="text-[11px] text-slate-500">{inspectedNode.positionLabel}</div>
          </div>
          <button
            type="button"
            onClick={() => {
              setSelectedNode(null);
              focusNodeRef.current = null;
            }}
            aria-label="Tutup detail sensor"
            className="p-1 text-slate-400 hover:text-slate-700 rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="mt-2 flex items-center justify-between text-xs">
          <span className="text-slate-500">Status Node</span>
          <NodeStatusIndicator status={inspectedNode.nodeStatus} />
        </div>

        {!inspectedNode.online && !snapshot.simulation.active ? (
          <div className="mt-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded p-2 flex items-start gap-2">
            <WifiOff className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-500" />
            <span>Sensor tidak mengirim data &gt; 5 detik. Perlu pengecekan perangkat.</span>
          </div>
        ) : (
          <dl className="mt-2 grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-md p-2">
            <div>
              <dt className="text-[10px] text-slate-500">Lendutan</dt>
              <dd className="text-xs font-mono font-semibold text-slate-900 tabular-nums">
                {inspectedNode.deflectionMm.toFixed(1)} mm
              </dd>
            </div>
            <div>
              <dt className="text-[10px] text-slate-500">Getaran</dt>
              <dd className="text-xs font-mono font-semibold text-slate-900 tabular-nums">
                {inspectedNode.vibrationG.toFixed(3)} g
              </dd>
            </div>
            <div>
              <dt className="text-[10px] text-slate-500">Frek. Alami</dt>
              <dd className="text-xs font-mono font-semibold text-slate-900 tabular-nums">
                {inspectedNode.naturalFreqHz.toFixed(2)} Hz
              </dd>
            </div>
          </dl>
        )}
      </>
    );
  };

  return (
    <div data-testid="bridge-3d-viewer" data-status={snapshot.status} className="w-full">
      <div
        className={`relative w-full ${heightClass} rounded-xl border border-slate-200 bg-sky-50 overflow-hidden select-none`}
      >
        {!webglFallback ? (
          <div ref={mountRef} className="w-full h-full" />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-slate-100 text-slate-700">
            <Eye className="w-8 h-8 text-slate-400 mb-2" />
            <p className="text-sm font-semibold">Visualisasi 3D WebGL tidak tersedia di peramban ini</p>
            <p className="text-xs text-slate-500 mt-1">
              Lendutan maks saat ini: {snapshot.summary.maxDeflectionMm.toFixed(1)} mm · Status: {snapshot.status}
            </p>
          </div>
        )}

        {/* Minimal Top-Left Spec Overlay */}
        <div className="pointer-events-none absolute top-3 left-3 z-10 max-w-[calc(100%-24px)] sm:max-w-sm bg-white/95 border border-slate-200 rounded-lg px-3 py-2 shadow-sm">
          <div className="text-xs font-semibold text-slate-900">
            Model 3D — Jembatan Sungai Brantas (PCI Girder 40 m)
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
            <span className="font-medium text-amber-800">Skala lendutan diperbesar</span>
            <span aria-hidden="true">·</span>
            <span className="hidden sm:inline">Putar / zoom dengan mouse</span>
            <span className="hidden sm:inline" aria-hidden="true">·</span>
            <span className="font-semibold" style={{ color: statusMeta.accentHex }}>
              Warna dek: {statusMeta.label}
            </span>
          </div>
        </div>

        {/* Selected Sensor Inspection Popover (Desktop Top-Right only) */}
        {inspectedNode && (
          <div
            data-testid="sensor-3d-popover"
            className="hidden sm:block absolute top-3 right-3 z-10 w-64 bg-white/95 border border-slate-200 rounded-lg p-3 shadow-sm"
          >
            {renderSensorDetails()}
          </div>
        )}

        {/* Collapsible Unified Bottom Control Dock */}
        <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center max-w-[96%]">
          <button
            type="button"
            onClick={() => setDockExpanded((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 bg-white/95 border border-slate-200 rounded-t-md hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            {dockExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
            {dockExpanded ? 'Sembunyikan Kontrol 3D' : 'Tampilkan Kontrol 3D'}
          </button>

          {dockExpanded && (
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-center gap-1.5 bg-white/95 border border-slate-200 rounded-lg px-2.5 py-1.5 shadow-sm">
              <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-md shrink-0">
                {(
                  [
                    { id: 'perspective', label: 'Perspektif' },
                    { id: 'side', label: 'Samping' },
                    { id: 'top', label: 'Atas' },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handlePresetClick(preset.id)}
                    className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                      activePreset === preset.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="h-4 w-px bg-slate-200 hidden sm:block shrink-0" aria-hidden="true" />

              <div className="flex items-center gap-1 shrink-0">
                <span className="text-[11px] text-slate-500 hidden md:inline mr-0.5 whitespace-nowrap">
                  <Crosshair className="w-3 h-3 inline mr-0.5" />
                  Sensor:
                </span>
                {DEVICE_IDS.map((id) => {
                  const n = snapshot.nodes[id];
                  const isSelected = selectedNode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleSelectSensor(id)}
                      className={`px-1.5 py-1 text-[11px] font-mono font-medium rounded border transition-colors whitespace-nowrap ${
                        isSelected
                          ? 'bg-slate-900 text-white border-slate-900'
                          : !n.online && !snapshot.simulation.active
                            ? 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {id}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => handlePresetClick('perspective')}
                aria-label="Reset sudut kamera 3D"
                className="p-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors shrink-0"
                title="Reset Kamera"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Selected Sensor Inspection Card on Mobile (< sm) */}
      {inspectedNode && (
        <div
          data-testid="sensor-3d-popover-mobile"
          className="sm:hidden mt-2.5 bg-white border border-slate-200 rounded-xl p-3 shadow-xs"
        >
          {renderSensorDetails()}
        </div>
      )}
    </div>
  );
}

export const Bridge3DViewer = React.memo(Bridge3DViewerInner);
