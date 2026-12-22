/**
 * 100% Offline Three.js BS6 Engine Cutaway Renderer
 * - Loads pivoted 18-body FreeCAD CAD export (models/bs6_engine.glb)
 * - Falls back seamlessly to a procedural cutaway engine if opened over file://
 * - True 720-degree 4-stroke kinematics synchronized to physical CAD geometry:
 *     • Crankshaft (36-1 flywheel), ConRod, Piston
 *     • 1:2 DOHC Camshafts mechanically locked to Intake_Valve_Assembly & Exhaust_Valve_Assembly
 *     • Brass Throttle_Valve (0-86 deg)
 *     • Dynamic Intake Air-Fuel stream + Fuel_Injector conical atomization spray
 *     • Spark_Plug electric arc lightning + flash sprite + expanding flame kernel
 *     • In-cylinder 4-stroke gas/combustion volume & swirling flame/ember particles
 *     • Exhaust gas path: Exhaust Valve -> Curved Port -> Header Elbow -> DPF Core -> Tailpipe plume
 *     • 600 C glowing orange-red DPF_Core regeneration & soot-linked exhaust color
 */
(function (global) {
  const R_CRANK = 0.040;          // 40 mm in meters
  const L_CONROD = 0.135;         // 135 mm in meters
  const PISTON_CROWN_OFF = 0.029; // Crown sits 29 mm above wrist pin
  const DOME_TOP_Y = 0.214;       // Pent-roof combustion dome ceiling
  const VALVE_MAX_LIFT = 0.0085;  // 8.5 mm clear open stroke (zero piston contact)

  // Valve stem OPEN unit vectors (converted from FreeCAD tilt +-16 deg to Three.js Y-up)
  const TILT_RAD = (16.0 * Math.PI) / 180.0;
  const IN_VALVE_DIR = { x: Math.sin(TILT_RAD), y: -Math.cos(TILT_RAD) };
  const EX_VALVE_DIR = { x: -Math.sin(TILT_RAD), y: -Math.cos(TILT_RAD) };

  // Camshaft lobe timing (lobe nose points straight down at tappet when rotZ === 0)
  // Intake peak at theta = 95 deg (cam = 47.5 deg), Exhaust peak at theta = 625 deg (cam = 312.5 deg)
  const IN_CAM_PEAK_DEG = 95.0;
  const EX_CAM_PEAK_DEG = 625.0;
  const CAM_HALF_WIDTH_RAD = (47.5 * Math.PI) / 180.0; // 190 deg crank duration per valve
  const IN_CAM_OFFSET = (IN_CAM_PEAK_DEG * 0.5 * Math.PI) / 180.0;
  const EX_CAM_OFFSET = ((EX_CAM_PEAK_DEG * 0.5 - 360.0) * Math.PI) / 180.0;

  // Exact CAD path coordinates (meters) from bs6_engine_cutaway.py
  const SPARK_GAP = { x: 0.0, y: 0.2130, z: 0.006 };
  const DPF_TILT_RAD = (55.0 * Math.PI) / 180.0;
  const DPF_UX = Math.cos(DPF_TILT_RAD);   // +0.5736
  const DPF_UY = -Math.sin(DPF_TILT_RAD);  // -0.8192
  const TAILPIPE_EXIT = {
    x: 0.10368 + 0.172 * DPF_UX,           // ~0.2023 m
    y: 0.20638 + 0.172 * DPF_UY,           // ~0.0655 m
  };

  function shortestAngleDiff(a, b) {
    let d = (a - b) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  function makeGlowTexture(innerRGBA, midRGBA, outerRGBA) {
    const size = 64;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    g.addColorStop(0.0, innerRGBA);
    g.addColorStop(0.35, midRGBA);
    g.addColorStop(1.0, outerRGBA);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  // Evaluate 2D exhaust gas centerline from Exhaust Valve (t=0) through Elbow & DPF Core to Tailpipe plume (t=1)
  function sampleExhaustPath(t) {
    // 0.00 -> 0.18: Exhaust valve seat (0.020, 0.211) -> curved head port exit (0.066, 0.226)
    if (t < 0.18) {
      const u = t / 0.18;
      const ang = ((116.4 - u * 26.4) * Math.PI) / 180.0;
      return {
        x: 0.066 + 0.1014 * Math.cos(ang),
        y: 0.1246 + 0.1014 * Math.sin(ang),
        zone: 0, // head port
      };
    }
    // 0.18 -> 0.36: Curved stainless header elbow (0.066, 0.226) -> DPF inlet (0.1037, 0.2064)
    if (t < 0.36) {
      const u = (t - 0.18) / 0.18;
      const ang = ((90.0 - u * 55.0) * Math.PI) / 180.0;
      return {
        x: 0.066 + 0.046 * Math.cos(ang),
        y: 0.180 + 0.046 * Math.sin(ang),
        zone: 1, // header elbow
      };
    }
    // 0.36 -> 0.72: Inside DPF canister & honeycomb core (s = 0..172 mm)
    if (t < 0.72) {
      const u = (t - 0.36) / 0.36;
      const s = u * 0.172;
      return {
        x: 0.10368 + s * DPF_UX,
        y: 0.20638 + s * DPF_UY,
        zone: u < 0.18 ? 1 : (u < 0.75 ? 2 : 3), // 2 = inside DPF core, 3 = outlet cone
      };
    }
    // 0.72 -> 1.00: Tailpipe exit billowing plume outward into room air
    const u = (t - 0.72) / 0.28;
    const dist = u * 0.165;
    // Slight warm exhaust buoyancy upward as it cools past the nozzle
    return {
      x: TAILPIPE_EXIT.x + dist * DPF_UX + u * u * 0.03,
      y: TAILPIPE_EXIT.y + dist * DPF_UY + u * u * 0.07,
      zone: 4, // tailpipe exhaust plume
    };
  }

  // Evaluate 2D intake air path from throttle body -> curved runner -> open intake valve -> cylinder bore
  function sampleIntakePath(t) {
    // 0.00 -> 0.48: Throttle body (-0.136, 0.218) -> intake head flange (-0.066, 0.2232)
    if (t < 0.48) {
      const u = t / 0.48;
      const x = -0.136 + u * 0.070;
      const y = 0.218 + Math.sin(u * Math.PI) * 0.011 + u * 0.0052;
      return { x, y, z: -0.006 * (1 - u) + 0.004 * u };
    }
    // 0.48 -> 0.78: Curved head intake port (-0.066, 0.2232) -> intake valve bowl (-0.020, 0.211)
    if (t < 0.78) {
      const u = (t - 0.48) / 0.30;
      const ang = ((90.0 - u * 26.2) * Math.PI) / 180.0;
      return {
        x: -0.066 + 0.1021 * Math.cos(ang),
        y: 0.1211 + 0.1021 * Math.sin(ang),
        z: 0.006,
      };
    }
    // 0.78 -> 1.00: Tumbling into combustion chamber past open intake valve
    const u = (t - 0.78) / 0.22;
    return {
      x: -0.020 + u * 0.026,
      y: 0.211 - u * 0.038,
      z: 0.008 + Math.sin(u * Math.PI) * 0.012,
    };
  }

  class BS6Engine3D {
    constructor(canvas, onStatus, onPhase) {
      this.canvas = canvas;
      this.onStatus = onStatus || function () {};
      this.onPhase = onPhase || function () {};
      this.parts = {};
      this.basePos = {};
      this.dpfMaterials = [];
      this.crankAngle = 0;
      this.simSpeed = 1.0; // Classroom slow-mo multiplier (0.25x, 0.5x, 1x, 2x)
      this.telemetry = { rpm: 1200, tps: 20, inj_ms: 2.5, regen: 0, dpf_temp: 310, mil: 0, soot: 28, dtc: "NONE" };
      this.usingGLB = false;
      this._lastPhaseEmit = 0;

      this._initScene();
      this._initEffects();
      this._loadModel();
      this._animate();
    }

    setSpeed(mult) {
      this.simSpeed = Math.max(0.05, Math.min(3.0, Number(mult) || 1.0));
    }

    _initScene() {
      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x0d1320);

      const w = this.canvas.clientWidth || 800;
      const h = this.canvas.clientHeight || 560;
      this.camera = new THREE.PerspectiveCamera(40, w / h, 0.01, 20);
      this.camera.position.set(-0.26, 0.24, 0.56);

      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, preserveDrawingBuffer: true });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(w, h, false);
      this.renderer.outputEncoding = THREE.sRGBEncoding;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.15;

      this.controls = new THREE.OrbitControls(this.camera, this.canvas);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.07;
      this.controls.target.set(0.01, 0.13, 0.0);
      this.controls.update();

      // Studio 3-point automotive lighting
      const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.9);
      this.scene.add(hemi);

      const key = new THREE.DirectionalLight(0xffffff, 1.35);
      key.position.set(-0.8, 1.2, 1.4);
      this.scene.add(key);

      const fill = new THREE.DirectionalLight(0x93c5fd, 0.65);
      fill.position.set(1.2, 0.4, 0.8);
      this.scene.add(fill);

      const rim = new THREE.DirectionalLight(0xfde68a, 0.55);
      rim.position.set(0.3, 0.9, -1.2);
      this.scene.add(rim);

      const grid = new THREE.GridHelper(0.8, 16, 0x26334a, 0x172030);
      grid.position.y = -0.082;
      this.scene.add(grid);

      this.engineRoot = new THREE.Group();
      this.scene.add(this.engineRoot);

      window.addEventListener("resize", () => this.resize());
    }

    resize() {
      const parent = this.canvas.parentElement;
      if (!parent) return;
      const w = parent.clientWidth || 800;
      const h = parent.clientHeight || 540;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
    }

    setCameraPreset(name) {
      const presets = {
        iso:      { pos: [-0.26, 0.23, 0.60], tgt: [0.02, 0.125, 0.0] },
        front:    { pos: [0.02, 0.135, 0.64], tgt: [0.02, 0.125, 0.0] },
        head:     { pos: [-0.02, 0.23, 0.42], tgt: [0.0, 0.20, 0.0] },
        throttle: { pos: [-0.18, 0.24, 0.24], tgt: [-0.11, 0.22, 0.0] },
        dpf:      { pos: [0.25, 0.15, 0.39],  tgt: [0.165, 0.105, 0.0] },
        rear:     { pos: [-0.28, 0.24, -0.52], tgt: [0.0, 0.13, 0.0] },
      };
      const p = presets[name] || presets.iso;
      this.camera.position.set(p.pos[0], p.pos[1], p.pos[2]);
      this.controls.target.set(p.tgt[0], p.tgt[1], p.tgt[2]);
      this.controls.update();
    }

    _initEffects() {
      // Soft radial textures generated completely offline (no external assets)
      const softDisc = makeGlowTexture(
        "rgba(255,255,255,1.0)",
        "rgba(255,255,255,0.55)",
        "rgba(255,255,255,0.0)"
      );
      const sparkTex = makeGlowTexture(
        "rgba(255,255,255,1.0)",
        "rgba(147,197,253,0.95)",
        "rgba(59,130,246,0.0)"
      );
      const smokeTex = makeGlowTexture(
        "rgba(255,255,255,0.82)",
        "rgba(210,218,230,0.42)",
        "rgba(120,130,145,0.0)"
      );

      // 1. In-Cylinder Dynamic Gas / Combustion Chamber Volume (tracks piston crown!)
      // Half-cylinder / full soft translucent glow sitting inside Ø80 bore front-facing cutaway
      const cylGeom = new THREE.CylinderGeometry(0.0382, 0.0382, 1.0, 28, 1, false, Math.PI * 0.5, Math.PI);
      this.chamberMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.chamberMesh = new THREE.Mesh(cylGeom, this.chamberMat);
      this.chamberMesh.position.set(0.0, 0.19, 0.002);
      this.engineRoot.add(this.chamberMesh);

      // Flat glowing top cap disc right underneath pent-roof dome so combustion pops from isometric angle
      const capGeom = new THREE.CircleGeometry(0.037, 24);
      this.domeCapMat = new THREE.MeshBasicMaterial({
        color: 0xffa726,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.domeCap = new THREE.Mesh(capGeom, this.domeCapMat);
      this.domeCap.rotation.x = Math.PI / 2;
      this.domeCap.position.set(0.0, DOME_TOP_Y - 0.004, 0.004);
      this.engineRoot.add(this.domeCap);

      // 2. Electric Spark Arc (2 jagged 3D lightning bolts + bright flare sprite + point light)
      this.sparkGroup = new THREE.Group();
      this.sparkGroup.position.set(SPARK_GAP.x, SPARK_GAP.y, SPARK_GAP.z);
      this.sparkBolts = [];
      for (let b = 0; b < 2; b++) {
        const boltPts = new Float32Array(7 * 3);
        const boltGeom = new THREE.BufferGeometry();
        boltGeom.setAttribute("position", new THREE.BufferAttribute(boltPts, 3));
        const boltMat = new THREE.LineBasicMaterial({
          color: b === 0 ? 0xffffff : 0x60a5fa,
          transparent: true,
          opacity: 0.0,
        });
        const line = new THREE.Line(boltGeom, boltMat);
        this.sparkBolts.push(line);
        this.sparkGroup.add(line);
      }
      this.sparkSpriteMat = new THREE.SpriteMaterial({
        map: sparkTex,
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.sparkSprite = new THREE.Sprite(this.sparkSpriteMat);
      this.sparkSprite.scale.set(0.028, 0.028, 1);
      this.sparkGroup.add(this.sparkSprite);
      this.engineRoot.add(this.sparkGroup);

      // Expanding Flame Kernel Sphere (radiates outward from spark tip at ignition)
      this.flameKernelMat = new THREE.MeshBasicMaterial({
        color: 0xffedd5,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.flameKernel = new THREE.Mesh(new THREE.SphereGeometry(0.036, 18, 14), this.flameKernelMat);
      this.flameKernel.position.set(0.0, 0.207, 0.008);
      this.engineRoot.add(this.flameKernel);

      // Dynamic Ignition + Combustion PointLight lighting the red cutaway walls & piston crown
      this.sparkLight = new THREE.PointLight(0x93c5fd, 0, 0.26);
      this.sparkLight.position.set(0.0, 0.206, 0.024);
      this.engineRoot.add(this.sparkLight);

      // 3. Valve Open Indicators (subtle glowing seat rings so back-row students see open/closed clearly!)
      const seatRingGeom = new THREE.RingGeometry(0.0115, 0.0165, 24);
      this.inValveGlowMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.inValveGlow = new THREE.Mesh(seatRingGeom, this.inValveGlowMat);
      this.inValveGlow.position.set(-0.020, 0.212, 0.010);
      this.inValveGlow.rotation.set(Math.PI * 0.42, 0.26, 0);
      this.engineRoot.add(this.inValveGlow);

      this.exValveGlowMat = new THREE.MeshBasicMaterial({
        color: 0xf97316,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.exValveGlow = new THREE.Mesh(seatRingGeom, this.exValveGlowMat);
      this.exValveGlow.position.set(0.020, 0.212, 0.010);
      this.exValveGlow.rotation.set(Math.PI * 0.42, -0.26, 0);
      this.engineRoot.add(this.exValveGlow);

      // 4. Intake Air-Fuel Mist Particles (throttle body -> runner -> open intake valve -> bore)
      const inCount = 110;
      const inPos = new Float32Array(inCount * 3);
      this.intakeSeeds = [];
      for (let i = 0; i < inCount; i++) {
        this.intakeSeeds.push({
          t: Math.random(),
          jitterX: (Math.random() - 0.5) * 0.012,
          jitterY: (Math.random() - 0.5) * 0.011,
          jitterZ: (Math.random() - 0.5) * 0.010,
          speed: 0.8 + Math.random() * 0.5,
        });
      }
      const inGeom = new THREE.BufferGeometry();
      inGeom.setAttribute("position", new THREE.BufferAttribute(inPos, 3));
      this.intakeMat = new THREE.PointsMaterial({
        map: softDisc,
        color: 0x38bdf8,
        size: 0.011,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.intakePoints = new THREE.Points(inGeom, this.intakeMat);
      this.engineRoot.add(this.intakePoints);

      // 5. Fuel Injector Conical Atomization Spray
      const sprayCount = 65;
      const spPos = new Float32Array(sprayCount * 3);
      this.spraySeeds = [];
      for (let i = 0; i < sprayCount; i++) {
        this.spraySeeds.push({
          t: Math.random(),
          spread: (Math.random() - 0.5) * 0.012,
          spreadZ: (Math.random() - 0.5) * 0.010,
        });
      }
      const spGeom = new THREE.BufferGeometry();
      spGeom.setAttribute("position", new THREE.BufferAttribute(spPos, 3));
      this.sprayMat = new THREE.PointsMaterial({
        map: softDisc,
        color: 0x7dd3fc,
        size: 0.008,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.sprayPoints = new THREE.Points(spGeom, this.sprayMat);
      this.engineRoot.add(this.sprayPoints);

      // 6. Swirling In-Cylinder Combustion Flame & Ember Particles
      const flameCount = 120;
      const flPos = new Float32Array(flameCount * 3);
      const flCol = new Float32Array(flameCount * 3);
      this.flameSeeds = [];
      for (let i = 0; i < flameCount; i++) {
        this.flameSeeds.push({
          ang: Math.random() * Math.PI * 2,
          rad: 0.006 + Math.random() * 0.029,
          h: Math.random(),
          spin: (Math.random() > 0.5 ? 1 : -1) * (2.5 + Math.random() * 4.0),
          rise: (Math.random() - 0.5) * 0.8,
        });
      }
      const flGeom = new THREE.BufferGeometry();
      flGeom.setAttribute("position", new THREE.BufferAttribute(flPos, 3));
      flGeom.setAttribute("color", new THREE.BufferAttribute(flCol, 3));
      this.flameMat = new THREE.PointsMaterial({
        map: softDisc,
        size: 0.020,
        vertexColors: true,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.flamePoints = new THREE.Points(flGeom, this.flameMat);
      this.engineRoot.add(this.flamePoints);

      // 7. Complete Exhaust Gas, Flame & DPF Tailpipe Plume (normal blending for crisp smoke/soot too!)
      const exhCount = 160;
      const exPos = new Float32Array(exhCount * 3);
      const exCol = new Float32Array(exhCount * 3);
      this.exhaustSeeds = [];
      for (let i = 0; i < exhCount; i++) {
        this.exhaustSeeds.push({
          t: Math.random(),
          spread: (Math.random() - 0.5) * 0.016,
          spreadZ: (Math.random() - 0.5) * 0.016,
          speed: 0.75 + Math.random() * 0.5,
        });
      }
      const exGeom = new THREE.BufferGeometry();
      exGeom.setAttribute("position", new THREE.BufferAttribute(exPos, 3));
      exGeom.setAttribute("color", new THREE.BufferAttribute(exCol, 3));
      this.exhaustMat = new THREE.PointsMaterial({
        map: smokeTex,
        size: 0.024,
        vertexColors: true,
        transparent: true,
        opacity: 0.78,
        blending: THREE.NormalBlending,
        depthWrite: false,
      });
      this.exhaustPoints = new THREE.Points(exGeom, this.exhaustMat);
      this.engineRoot.add(this.exhaustPoints);

      // Subtle glowing DPF tailpipe ember glow during 600C Active Regen
      this.dpfLight = new THREE.PointLight(0xff5a1f, 0, 0.22);
      this.dpfLight.position.set(0.145, 0.140, 0.032);
      this.engineRoot.add(this.dpfLight);
    }

    _loadModel() {
      if (typeof THREE.GLTFLoader !== "function") {
        this._buildProceduralFallback();
        return;
      }
      const loader = new THREE.GLTFLoader();
      loader.load(
        "models/bs6_engine.glb?v=4",
        (gltf) => {
          this.usingGLB = true;
          this.engineRoot.add(gltf.scene);
          gltf.scene.traverse((obj) => {
            if (obj.name) {
              this.parts[obj.name] = obj;
              this.basePos[obj.name] = obj.position.clone();
            }
            if (obj.isMesh && (obj.name === "DPF_Core" || (obj.parent && obj.parent.name === "DPF_Core"))) {
              const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
              mats.forEach((m) => {
                if (m && m.emissive) this.dpfMaterials.push(m);
              });
            }
          });
          this.onStatus("CAD Model Loaded: bs6_engine.glb (18 FreeCAD Parts)", "ok");
        },
        undefined,
        () => {
          this._buildProceduralFallback();
        }
      );
    }

    _buildProceduralFallback() {
      this.usingGLB = false;
      const matBlock = new THREE.MeshStandardMaterial({ color: 0x9aa4b2, metalness: 0.7, roughness: 0.4 });
      const matSteel = new THREE.MeshStandardMaterial({ color: 0x4b5563, metalness: 0.85, roughness: 0.3 });
      const matAlum = new THREE.MeshStandardMaterial({ color: 0xdbe2ea, metalness: 0.85, roughness: 0.25 });
      const matBrass = new THREE.MeshStandardMaterial({ color: 0xdca530, metalness: 0.9, roughness: 0.25 });
      const matDPF = new THREE.MeshStandardMaterial({ color: 0x4a453f, metalness: 0.1, roughness: 0.85 });
      this.dpfMaterials.push(matDPF);

      const block = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, 0.07), matBlock);
      block.position.set(0, 0.11, -0.04);
      this.engineRoot.add(block);

      const crank = new THREE.Group();
      const web = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.03, 24), matSteel);
      web.rotation.x = Math.PI / 2;
      crank.add(web);
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.046, 16), matAlum);
      pin.rotation.x = Math.PI / 2;
      pin.position.set(0, R_CRANK, 0);
      crank.add(pin);
      this.parts.Crankshaft = crank;
      this.engineRoot.add(crank);

      const conrod = new THREE.Group();
      const shank = new THREE.Mesh(new THREE.BoxGeometry(0.018, L_CONROD, 0.016), matSteel);
      shank.position.set(0, L_CONROD / 2, 0);
      conrod.add(shank);
      conrod.position.set(0, R_CRANK, 0);
      this.parts.ConRod = conrod;
      this.engineRoot.add(conrod);

      const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.039, 0.039, 0.054, 24), matAlum);
      piston.position.set(0, R_CRANK + L_CONROD, 0);
      this.parts.Piston = piston;
      this.engineRoot.add(piston);

      // Procedural fallback Intake & Exhaust poppet valves
      const makeValve = (x, tilt) => {
        const g = new THREE.Group();
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.055, 12), matSteel);
        stem.position.y = 0.027;
        const head = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.014, 0.004, 16), matAlum);
        g.add(stem, head);
        g.position.set(x, 0.211, 0.004);
        g.rotation.z = tilt;
        this.engineRoot.add(g);
        return g;
      };
      this.parts.Intake_Valve_Assembly = makeValve(-0.020, -TILT_RAD);
      this.basePos.Intake_Valve_Assembly = this.parts.Intake_Valve_Assembly.position.clone();
      this.parts.Exhaust_Valve_Assembly = makeValve(0.020, TILT_RAD);
      this.basePos.Exhaust_Valve_Assembly = this.parts.Exhaust_Valve_Assembly.position.clone();

      const throttle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.003, 24), matBrass);
      throttle.rotation.x = Math.PI / 2;
      throttle.position.set(-0.136, 0.218, -0.0085);
      this.parts.Throttle_Valve = throttle;
      this.engineRoot.add(throttle);

      const dpf = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.088, 24), matDPF);
      dpf.position.set(0.145, 0.143, 0);
      dpf.rotation.z = -Math.PI * 0.3;
      this.parts.DPF_Core = dpf;
      this.engineRoot.add(dpf);

      this.onStatus("Procedural Fallback Active (Run via launch_workshop.bat for CAD GLB)", "warn");
    }

    updateTelemetry(t) {
      if (t) this.telemetry = Object.assign({}, this.telemetry, t);
    }

    _updateSparkArc(sparkStrength) {
      if (sparkStrength <= 0.02) {
        this.sparkSpriteMat.opacity = 0;
        this.sparkBolts.forEach((l) => { l.material.opacity = 0; });
        return;
      }
      this.sparkSpriteMat.opacity = Math.min(1.0, sparkStrength * 1.15);
      const scale = 0.022 + sparkStrength * 0.022 + Math.random() * 0.008;
      this.sparkSprite.scale.set(scale, scale, 1);

      // Update jagged lightning segments jumping across electrode gap
      this.sparkBolts.forEach((line, bIdx) => {
        const attr = line.geometry.attributes.position;
        for (let i = 0; i < 7; i++) {
          const u = i / 6;
          const x = (bIdx === 0 ? 0.0 : -0.001) + (Math.random() - 0.5) * 0.005 * Math.sin(u * Math.PI);
          const y = 0.003 - u * 0.007 + (Math.random() - 0.5) * 0.0018;
          const z = (Math.random() - 0.5) * 0.003 * Math.sin(u * Math.PI);
          attr.setXYZ(i, x, y, z);
        }
        attr.needsUpdate = true;
        line.material.opacity = Math.min(1.0, sparkStrength);
      });
    }

    _animate() {
      requestAnimationFrame(() => this._animate());
      const now = performance.now();
      const dt = Math.min(0.05, (now - (this._lastTime || now)) / 1000);
      this._lastTime = now;

      const t = this.telemetry;
      // Scale angular velocity so 800-6000 RPM is clear on a 60Hz projector, multiplied by slow-mo control
      const visualRadPerSec = (Math.max(0, t.rpm) / 60) * 0.34 * this.simSpeed;
      this.crankAngle = (this.crankAngle + visualRadPerSec * dt) % (Math.PI * 4);
      const theta = this.crankAngle;
      const deg = (theta * 180.0) / Math.PI; // 0 .. 720 deg

      // 1. Exact Slider-Crank Kinematics
      const xPin = R_CRANK * Math.sin(theta);
      const yPin = R_CRANK * Math.cos(theta);
      const yWrist = yPin + Math.sqrt(Math.max(1e-6, L_CONROD * L_CONROD - xPin * xPin));
      const yCrown = yWrist + PISTON_CROWN_OFF;
      const phi = Math.asin(Math.max(-0.99, Math.min(0.99, xPin / L_CONROD)));

      if (this.parts.Crankshaft) this.parts.Crankshaft.rotation.z = -theta;
      if (this.parts.ConRod) {
        this.parts.ConRod.position.x = xPin;
        this.parts.ConRod.position.y = yPin;
        this.parts.ConRod.rotation.z = phi;
      }
      if (this.parts.Piston) this.parts.Piston.position.y = yWrist;

      // 2. 1:2 DOHC Camshafts mechanically phased to Intake (95 deg) & Exhaust (625 deg)
      const inCamRot = -theta * 0.5 + IN_CAM_OFFSET;
      const exCamRot = -theta * 0.5 + EX_CAM_OFFSET;
      if (this.parts.Intake_Camshaft) this.parts.Intake_Camshaft.rotation.z = inCamRot;
      if (this.parts.Exhaust_Camshaft) this.parts.Exhaust_Camshaft.rotation.z = exCamRot;

      // Valve lifts locked directly to physical cam-lobe nose pointing down (rotZ === 0)
      const inDelta = Math.abs(shortestAngleDiff(inCamRot, 0));
      const inLiftNorm = inDelta < CAM_HALF_WIDTH_RAD
        ? 0.5 * (1.0 + Math.cos((inDelta * Math.PI) / CAM_HALF_WIDTH_RAD))
        : 0.0;
      const exDelta = Math.abs(shortestAngleDiff(exCamRot, 0));
      const exLiftNorm = exDelta < CAM_HALF_WIDTH_RAD
        ? 0.5 * (1.0 + Math.cos((exDelta * Math.PI) / CAM_HALF_WIDTH_RAD))
        : 0.0;

      if (this.parts.Intake_Valve_Assembly && this.basePos.Intake_Valve_Assembly) {
        const bp = this.basePos.Intake_Valve_Assembly;
        const d = inLiftNorm * VALVE_MAX_LIFT;
        this.parts.Intake_Valve_Assembly.position.set(
          bp.x + IN_VALVE_DIR.x * d,
          bp.y + IN_VALVE_DIR.y * d,
          bp.z
        );
      }
      if (this.parts.Exhaust_Valve_Assembly && this.basePos.Exhaust_Valve_Assembly) {
        const bp = this.basePos.Exhaust_Valve_Assembly;
        const d = exLiftNorm * VALVE_MAX_LIFT;
        this.parts.Exhaust_Valve_Assembly.position.set(
          bp.x + EX_VALVE_DIR.x * d,
          bp.y + EX_VALVE_DIR.y * d,
          bp.z
        );
      }

      // Highlight open valve seat gaps clearly for projector visibility
      this.inValveGlowMat.opacity = inLiftNorm * 0.85;
      this.exValveGlowMat.opacity = exLiftNorm * 0.90;

      // 3. Throttle Butterfly Disc (0 - 86 deg)
      if (this.parts.Throttle_Valve) {
        const openRad = (Math.max(0, Math.min(100, t.tps)) / 100.0) * (Math.PI * 0.46);
        this.parts.Throttle_Valve.rotation.x = openRad;
      }

      // 4. 4-Stroke Cycle State & Dynamic Chamber Glow
      //   0-180: Intake | 180-360: Compression | 360-540: Power (Spark @ 352-382) | 540-720: Exhaust
      let phaseName = "INTAKE";
      let phaseIdx = 0;
      let sparkStrength = 0.0;
      let flameIntensity = 0.0;
      let exhaustPulse = 0.0;

      // Spark ignition arc right around firing TDC (352..386 deg)
      if (deg >= 352 && deg <= 386) {
        const u = (deg - 352) / 34.0;
        sparkStrength = Math.sin(u * Math.PI);
      }
      this._updateSparkArc(sparkStrength);

      // Dynamic combustion cylinder stretching from moving piston crown up to dome top
      const chamberH = Math.max(0.008, DOME_TOP_Y - yCrown);
      this.chamberMesh.scale.set(1, chamberH, 1);
      this.chamberMesh.position.y = yCrown + chamberH * 0.5;

      const isOverheat = t.dtc === "P0217" || Number(t.ect || 80) >= 100;

      if (deg < 180) {
        // 1. INTAKE STROKE
        phaseName = "1. INTAKE";
        phaseIdx = 1;
        const u = deg / 180.0;
        this.chamberMat.color.setHex(0x38bdf8);
        this.chamberMat.opacity = 0.08 + u * 0.20;
        this.domeCapMat.opacity = 0.0;
        this.flameKernelMat.opacity = 0.0;
        this.sparkLight.color.setHex(0x38bdf8);
        this.sparkLight.intensity = inLiftNorm * 0.65;
      } else if (deg < 360) {
        // 2. COMPRESSION STROKE
        phaseName = "2. COMPRESSION";
        phaseIdx = 2;
        const u = (deg - 180) / 180.0;
        // Cool blue warming to pressurized white-cyan just before spark
        this.chamberMat.color.setRGB(0.22 + u * 0.68, 0.72 + u * 0.24, 0.98);
        this.chamberMat.opacity = 0.22 + u * 0.42;
        this.domeCapMat.color.setHex(0xbae6fd);
        this.domeCapMat.opacity = u * u * 0.35;
        this.flameKernelMat.opacity = sparkStrength * 0.55;
        this.flameKernel.scale.setScalar(0.2 + sparkStrength * 0.45);
        this.sparkLight.color.setHex(0x93c5fd);
        this.sparkLight.intensity = sparkStrength > 0 ? 5.5 * sparkStrength : u * 0.8;
      } else if (deg < 540) {
        // 3. POWER (IGNITION & COMBUSTION) STROKE
        phaseName = deg < 395 ? "3. IGNITION!" : "3. POWER";
        phaseIdx = 3;
        const u = (deg - 360) / 180.0;
        flameIntensity = Math.max(0, Math.pow(1.0 - u, 0.72));

        // Expanding flame kernel near TDC (360..410 deg)
        if (deg < 412) {
          const ku = (deg - 360) / 52.0;
          this.flameKernel.scale.setScalar(0.35 + ku * 0.95);
          this.flameKernelMat.color.setRGB(1.0, 0.95 - ku * 0.45, 0.75 - ku * 0.68);
          this.flameKernelMat.opacity = (1.0 - ku) * 0.92;
        } else {
          this.flameKernelMat.opacity = 0.0;
        }

        // Vivid White-Yellow -> Orange -> Deep Red-Amber expanding combustion gas
        const gCh = Math.max(0.14, 0.92 - u * 0.78);
        const bCh = Math.max(0.02, 0.55 - u * 0.95);
        this.chamberMat.color.setRGB(1.0, gCh, bCh);
        this.chamberMat.opacity = 0.16 + flameIntensity * (isOverheat ? 0.78 : 0.64);
        this.domeCapMat.color.setRGB(1.0, Math.max(0.2, 0.85 - u * 0.65), Math.max(0.04, 0.35 - u * 0.5));
        this.domeCapMat.opacity = flameIntensity * 0.72;

        const flicker = 0.85 + Math.random() * 0.3;
        this.sparkLight.color.setRGB(1.0, Math.max(0.3, 0.88 - u * 0.6), Math.max(0.05, 0.5 - u * 0.7));
        this.sparkLight.intensity = (sparkStrength * 4.5 + flameIntensity * 5.2) * flicker;
      } else {
        // 4. EXHAUST STROKE
        phaseName = "4. EXHAUST";
        phaseIdx = 4;
        const u = (deg - 540) / 180.0;
        exhaustPulse = Math.sin(u * Math.PI);
        // Cooling ember-amber fading into warm smoky grey as piston sweeps out
        this.chamberMat.color.setRGB(0.92 - u * 0.40, 0.38 - u * 0.12, 0.16 + u * 0.18);
        this.chamberMat.opacity = 0.28 * (1.0 - u * 0.55);
        this.domeCapMat.opacity = 0.18 * (1.0 - u);
        this.flameKernelMat.opacity = 0.0;
        this.sparkLight.color.setHex(0xf97316);
        this.sparkLight.intensity = 1.0 * (1.0 - u);
      }

      // 5. Swirling Combustion Flame & Ember Particles
      const flPos = this.flamePoints.geometry.attributes.position;
      const flCol = this.flamePoints.geometry.attributes.color;
      if (flameIntensity > 0.03) {
        const u = (deg - 360) / 180.0;
        this.flameMat.opacity = Math.min(0.95, flameIntensity * 1.15);
        for (let i = 0; i < this.flameSeeds.length; i++) {
          const s = this.flameSeeds[i];
          s.ang += dt * s.spin * this.simSpeed;
          const hFrac = (s.h + dt * s.rise * this.simSpeed + 1.0) % 1.0;
          s.h = hFrac;
          const px = Math.cos(s.ang) * s.rad;
          const pz = Math.abs(Math.sin(s.ang)) * s.rad * 0.85 + 0.004; // Keep inside open front cutaway!
          const py = yCrown + 0.004 + hFrac * Math.max(0.005, chamberH - 0.006);
          flPos.setXYZ(i, px, py, pz);
          // Core hot yellow-white near dome, cooling orange-red near piston/walls
          const heat = Math.max(0, 1.0 - u * 0.9 - (s.rad / 0.035) * 0.35);
          flCol.setXYZ(i, 1.0, 0.22 + heat * 0.72, 0.04 + heat * heat * 0.58);
        }
        flPos.needsUpdate = true;
        flCol.needsUpdate = true;
      } else {
        this.flameMat.opacity = 0.0;
      }

      // 6. Intake Air-Fuel Mist Flow (accelerates during Intake stroke!)
      const inPos = this.intakePoints.geometry.attributes.position;
      const tpsFactor = 0.25 + (Math.max(0, Math.min(100, t.tps || 20)) / 100.0) * 0.75;
      const inFlowSpeed = (0.35 + inLiftNorm * 1.55) * (0.65 + (t.rpm / 3500)) * tpsFactor * this.simSpeed;
      for (let i = 0; i < this.intakeSeeds.length; i++) {
        const s = this.intakeSeeds[i];
        s.t = (s.t + dt * inFlowSpeed * s.speed) % 1.0;
        // When intake valve is closed, clamp particles back before the valve bowl!
        const pathT = inLiftNorm > 0.08 ? s.t : s.t * 0.74;
        const p = sampleIntakePath(pathT);
        inPos.setXYZ(i, p.x + s.jitterX * pathT, p.y + s.jitterY * pathT, p.z + s.jitterZ * pathT);
      }
      inPos.needsUpdate = true;
      this.intakeMat.opacity = 0.32 + tpsFactor * 0.38 + inLiftNorm * 0.28;

      // 7. Bosch Fuel Injector Conical Atomization Spray (exact coaxial CAD nozzle tip)
      const spPos = this.sprayPoints.geometry.attributes.position;
      const injMs = Number(t.inj_ms || 2.0);
      const sprayLen = 0.024 + Math.min(1.0, injMs / 10.0) * 0.032;
      const spSpeed = (1.1 + (t.rpm / 3000) * 1.6) * this.simSpeed;
      for (let i = 0; i < this.spraySeeds.length; i++) {
        const s = this.spraySeeds[i];
        s.t = (s.t + dt * spSpeed) % 1.0;
        const dist = s.t * sprayLen;
        // Origin at exact Fuel_Injector nozzle tip (-0.0843, 0.2248, 0.005) spraying down-right at 38 deg
        // gently turning along intake port airflow toward open intake valve
        const dirX = 0.616 + s.t * 0.28;
        const dirY = -0.788 + s.t * 0.56;
        const x = -0.0843 + dist * dirX + s.spread * s.t;
        const y = 0.2248 + dist * dirY + s.spread * 0.45 * s.t;
        const z = 0.005 + s.spreadZ * s.t;
        spPos.setXYZ(i, x, y, z);
      }
      spPos.needsUpdate = true;
      this.sprayMat.opacity = Math.min(0.95, 0.25 + injMs / 11.0) * (inLiftNorm > 0.05 ? 1.0 : 0.45);

      // 8. Complete Exhaust Gas, Flame & DPF Tailpipe Plume
      const exPos = this.exhaustPoints.geometry.attributes.position;
      const exCol = this.exhaustPoints.geometry.attributes.color;
      const soot = Math.max(0, Math.min(100, Number(t.soot || 28)));
      const sootFrac = soot / 100.0;
      const isRegen = Boolean(t.regen);
      const exSpeed = (0.48 + exLiftNorm * 1.25 + (t.rpm / 4500) * 0.75) * this.simSpeed;
      for (let i = 0; i < this.exhaustSeeds.length; i++) {
        const s = this.exhaustSeeds[i];
        s.t = (s.t + dt * exSpeed * s.speed) % 1.0;
        const p = sampleExhaustPath(s.t);
        const fan = p.zone === 4 ? (1.0 + (s.t - 0.72) * 8.5) : (p.zone === 2 ? 1.45 : 0.65);
        exPos.setXYZ(i, p.x + s.spread * fan, p.y + s.spread * fan * 0.6, 0.006 + s.spreadZ * fan);

        // Color per exhaust zone & live BS6 aftertreatment state
        if (p.zone === 0 || p.zone === 1) {
          // Glowing hot exhaust exiting valve -> curved head port -> header elbow
          const boost = 0.75 + exhaustPulse * 0.25;
          exCol.setXYZ(i, 1.0 * boost, (isOverheat ? 0.38 : 0.50) * boost, 0.14);
        } else if (p.zone === 2) {
          // Inside DPF Honeycomb Core
          if (isRegen) {
            exCol.setXYZ(i, 1.0, 0.48, 0.08); // Incandescent 600C soot burn-off!
          } else if (sootFrac > 0.65) {
            exCol.setXYZ(i, 0.35, 0.32, 0.30); // Soot-clogged core
          } else {
            exCol.setXYZ(i, 0.85, 0.46, 0.22);
          }
        } else {
          // Post-DPF outlet cone & tailpipe plume into open air
          if (isRegen) {
            exCol.setXYZ(i, 0.96, 0.78, 0.62); // Warm clean regen steam wisps
          } else if (sootFrac > 0.65) {
            const dark = 0.18 + (1.0 - sootFrac) * 0.35;
            exCol.setXYZ(i, dark, dark, dark + 0.02); // Heavy dark soot smoke (P2463!)
          } else {
            exCol.setXYZ(i, 0.78, 0.84, 0.92); // Clean BS6 translucent white-blue wisps
          }
        }
      }
      exPos.needsUpdate = true;
      exCol.needsUpdate = true;
      this.exhaustMat.opacity = isRegen ? 0.84 : (0.48 + exhaustPulse * 0.25 + sootFrac * 0.22);

      // 9. DPF Core 600 C glowing orange-red transition during Active Regeneration
      const temp = Number(t.dpf_temp || 300);
      const glow = isRegen ? Math.max(0.45, Math.min(1.0, (temp - 360) / 250)) : Math.max(0, (temp - 440) / 220);
      this.dpfMaterials.forEach((m) => {
        m.emissive.setRGB(glow * 1.0, glow * 0.24, glow * 0.02);
        m.emissiveIntensity = glow * 1.65;
      });
      this.dpfLight.intensity = glow * 2.2;

      // Throttle HUD phase callback to ~15 Hz so DOM stays silky smooth
      const phaseObj = {
        phaseIdx,
        phaseName,
        crankDeg: Math.round(deg) % 720,
        inOpen: inLiftNorm > 0.12,
        exOpen: exLiftNorm > 0.12,
        inLiftPct: Math.round(inLiftNorm * 100),
        exLiftPct: Math.round(exLiftNorm * 100),
      };
      this.lastPhase = phaseObj;
      if (now - this._lastPhaseEmit > 65) {
        this._lastPhaseEmit = now;
        this.onPhase(phaseObj);
      }

      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    }
  }

  global.BS6Engine3D = BS6Engine3D;
})(window);
