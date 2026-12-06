import React, { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { useWorldPulseStore } from '../store/useWorldPulseStore'
import { LAYER_CONFIGS, type LayerId, type NormalizedEvent } from '../types/telemetry'
import {
  EARTH_RADIUS,
  buildGreatCircleArc,
  getSunDirection,
  latLonToVector3,
  vector3ToLatLon,
} from '../utils/geo'

interface GlobeViewProps {
  onExplorePoint: (lat: number, lon: number) => void
  controlsActionRef: React.MutableRefObject<{
    zoomIn: () => void
    zoomOut: () => void
    resetView: () => void
  } | null>
}

interface MarkerBucket {
  layer: LayerId
  mesh: THREE.InstancedMesh
  events: NormalizedEvent[]
}

const EARTH_VERT_SHADER = `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPosition;

  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`

const EARTH_FRAG_SHADER = `
  uniform sampler2D uDayTex;
  uniform sampler2D uNightTex;
  uniform sampler2D uSpecTex;
  uniform vec3 uSunDir;
  uniform float uUseDayNight;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPosition;

  void main() {
    vec3 normal = normalize(vWorldNormal);
    vec3 dayColor = texture2D(uDayTex, vUv).rgb;
    vec3 nightColor = texture2D(uNightTex, vUv).rgb;
    float specMask = texture2D(uSpecTex, vUv).r;

    if (uUseDayNight < 0.5) {
      // Uniform subtle tactical illumination mode
      vec3 viewDir = normalize(cameraPosition - vWorldPosition);
      float rim = pow(1.0 - max(dot(normal, viewDir), 0.0), 2.5);
      vec3 base = dayColor * 0.82 + nightColor * 0.35 + vec3(0.05, 0.16, 0.28) * rim * 0.5;
      gl_FragColor = vec4(base, 1.0);
      return;
    }

    float sunDot = dot(normal, normalize(uSunDir));
    float dayFactor = smoothstep(-0.18, 0.22, sunDot);
    float twilight = smoothstep(-0.25, 0.0, sunDot) * (1.0 - smoothstep(0.0, 0.25, sunDot));

    // Ocean specular highlight on lit side
    vec3 viewDir = normalize(cameraPosition - vWorldPosition);
    vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
    float spec = pow(max(dot(normal, halfVec), 0.0), 36.0) * specMask * max(sunDot, 0.0) * 0.42;

    // Night side shows dark blue-slate Earth ambient + warm city lights
    vec3 nightBase = dayColor * 0.055 + vec3(0.01, 0.018, 0.035);
    vec3 cityLights = nightColor * vec3(1.15, 0.88, 0.52) * 1.35 * (1.0 - dayFactor);
    vec3 litDay = dayColor * (0.35 + 0.72 * max(sunDot, 0.0)) + vec3(spec);
    vec3 twilightTint = vec3(0.32, 0.15, 0.08) * twilight * 0.28;

    vec3 finalColor = mix(nightBase + cityLights, litDay, dayFactor) + twilightTint;
    gl_FragColor = vec4(finalColor, 1.0);
  }
`

const ATMOS_VERT_SHADER = `
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  void main() {
    vNormal = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const ATMOS_FRAG_SHADER = `
  uniform vec3 uSunDir;
  uniform float uUseDayNight;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  void main() {
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float intensity = pow(0.68 - dot(vNormal, viewDir), 3.4);
    float sunFactor = uUseDayNight > 0.5 ? smoothstep(-0.35, 0.5, dot(vNormal, normalize(uSunDir))) : 0.75;
    vec3 glow = mix(vec3(0.08, 0.24, 0.55), vec3(0.18, 0.72, 0.96), sunFactor);
    gl_FragColor = vec4(glow, clamp(intensity * (0.45 + 0.55 * sunFactor), 0.0, 0.75));
  }
`

export const GlobeView: React.FC<GlobeViewProps> = ({ onExplorePoint, controlsActionRef }) => {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [hoveredInfo, setHoveredInfo] = useState<{
    x: number
    y: number
    event: NormalizedEvent
  } | null>(null)

  const enabledLayers = useWorldPulseStore((s) => s.enabledLayers)
  const eventsByLayer = useWorldPulseStore((s) => s.eventsByLayer)
  const selectedEvent = useWorldPulseStore((s) => s.selectedEvent)
  const cameraTarget = useWorldPulseStore((s) => s.cameraTarget)
  const autoRotate = useWorldPulseStore((s) => s.autoRotate)
  const showDayNight = useWorldPulseStore((s) => s.showDayNight)
  const showClouds = useWorldPulseStore((s) => s.showClouds)
  const showAtmosphere = useWorldPulseStore((s) => s.showAtmosphere)
  const showFlightArcs = useWorldPulseStore((s) => s.showFlightArcs)
  const performanceTier = useWorldPulseStore((s) => s.performanceTier)
  const replayMode = useWorldPulseStore((s) => s.replayMode)
  const replayTimestamp = useWorldPulseStore((s) => s.replayTimestamp)
  const replayData = useWorldPulseStore((s) => s.replayData)

  const selectEvent = useWorldPulseStore((s) => s.selectEvent)
  const setViewport = useWorldPulseStore((s) => s.setViewport)

  const maxPerLayer = useMemo(() => {
    if (performanceTier === 'low') return 260
    if (performanceTier === 'balanced') return 700
    return 1500
  }, [performanceTier])

  const sceneRefs = useRef<{
    renderer?: THREE.WebGLRenderer
    scene?: THREE.Scene
    camera?: THREE.PerspectiveCamera
    controls?: OrbitControls
    earthMat?: THREE.ShaderMaterial
    atmosMesh?: THREE.Mesh
    atmosMat?: THREE.ShaderMaterial
    cloudMesh?: THREE.Mesh
    markersGroup?: THREE.Group
    arcsGroup?: THREE.Group
    selectionRing?: THREE.Mesh
    markerBuckets: MarkerBucket[]
    flyAnim?: {
      startPos: THREE.Vector3
      endPos: THREE.Vector3
      progress: number
    } | null
  }>({ markerBuckets: [] })

  const workerRef = useRef<Worker | null>(null)
  const workerReqIdRef = useRef(0)
  const zoomRef = useRef(2.2)

  // Initialize Three.js WebGL scene once
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const width = container.clientWidth || window.innerWidth
    const height = container.clientHeight || window.innerHeight

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 100)
    camera.position.set(0.2, 0.65, 2.55)

    const renderer = new THREE.WebGLRenderer({
      antialias: performanceTier !== 'low',
      powerPreference: 'high-performance',
      alpha: false,
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, performanceTier === 'low' ? 1.25 : 2))
    renderer.setSize(width, height)
    renderer.setClearColor(0x04060a, 1)
    container.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.06
    controls.enablePan = false
    controls.minDistance = 1.18
    controls.maxDistance = 4.6
    controls.rotateSpeed = 0.55
    controls.zoomSpeed = 0.85

    // Subtle deep-space starfield
    const starCount = performanceTier === 'low' ? 900 : 2200
    const starPos = new Float32Array(starCount * 3)
    const starCol = new Float32Array(starCount * 3)
    for (let i = 0; i < starCount; i++) {
      const r = 18 + Math.random() * 35
      const theta = Math.random() * Math.PI * 2
      const phi = Math.acos(2 * Math.random() - 1)
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta)
      starPos[i * 3 + 1] = r * Math.cos(phi)
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta)
      const lum = 0.45 + Math.random() * 0.55
      starCol[i * 3] = lum * 0.92
      starCol[i * 3 + 1] = lum * 0.96
      starCol[i * 3 + 2] = lum
    }
    const starGeo = new THREE.BufferGeometry()
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3))
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3))
    const starMat = new THREE.PointsMaterial({
      size: 0.06,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      sizeAttenuation: true,
    })
    const stars = new THREE.Points(starGeo, starMat)
    scene.add(stars)

    // Load local Earth textures (placed in public/textures/)
    const loader = new THREE.TextureLoader()
    const dayTex = loader.load('/textures/earth_day.jpg')
    const nightTex = loader.load('/textures/earth_night.jpg')
    const specTex = loader.load('/textures/earth_specular.jpg')
    const cloudTex = loader.load('/textures/earth_clouds.png')
    dayTex.colorSpace = THREE.SRGBColorSpace
    nightTex.colorSpace = THREE.SRGBColorSpace

    const sunDir = getSunDirection(new Date())
    const earthGeo = new THREE.SphereGeometry(EARTH_RADIUS, 72, 72)
    const earthMat = new THREE.ShaderMaterial({
      vertexShader: EARTH_VERT_SHADER,
      fragmentShader: EARTH_FRAG_SHADER,
      uniforms: {
        uDayTex: { value: dayTex },
        uNightTex: { value: nightTex },
        uSpecTex: { value: specTex },
        uSunDir: { value: sunDir },
        uUseDayNight: { value: 1.0 },
      },
    })
    const earthMesh = new THREE.Mesh(earthGeo, earthMat)
    scene.add(earthMesh)

    // Subtle tactical lat/lon graticule lines for precision mission-control feel
    const gratPositions: number[] = []
    for (let lat = -60; lat <= 60; lat += 30) {
      for (let lon = -180; lon < 180; lon += 6) {
        const p1 = latLonToVector3(lat, lon, EARTH_RADIUS + 0.002)
        const p2 = latLonToVector3(lat, lon + 6, EARTH_RADIUS + 0.002)
        gratPositions.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z)
      }
    }
    for (let lon = -180; lon < 180; lon += 30) {
      for (let lat = -84; lat < 84; lat += 6) {
        const p1 = latLonToVector3(lat, lon, EARTH_RADIUS + 0.002)
        const p2 = latLonToVector3(lat + 6, lon, EARTH_RADIUS + 0.002)
        gratPositions.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z)
      }
    }
    const gratGeo = new THREE.BufferGeometry()
    gratGeo.setAttribute('position', new THREE.Float32BufferAttribute(gratPositions, 3))
    const gratMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.08,
    })
    scene.add(new THREE.LineSegments(gratGeo, gratMat))

    // Realistic drifting cloud shell
    const cloudGeo = new THREE.SphereGeometry(EARTH_RADIUS + 0.009, 64, 64)
    const cloudMat = new THREE.MeshBasicMaterial({
      map: cloudTex,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat)
    scene.add(cloudMesh)

    // Atmospheric Rayleigh glow rim
    const atmosGeo = new THREE.SphereGeometry(EARTH_RADIUS + 0.095, 64, 64)
    const atmosMat = new THREE.ShaderMaterial({
      vertexShader: ATMOS_VERT_SHADER,
      fragmentShader: ATMOS_FRAG_SHADER,
      uniforms: {
        uSunDir: { value: sunDir },
        uUseDayNight: { value: 1.0 },
      },
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat)
    scene.add(atmosMesh)

    const markersGroup = new THREE.Group()
    const arcsGroup = new THREE.Group()
    scene.add(markersGroup)
    scene.add(arcsGroup)

    // Selection target ring
    const ringGeo = new THREE.RingGeometry(0.016, 0.025, 32)
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    })
    const selectionRing = new THREE.Mesh(ringGeo, ringMat)
    selectionRing.visible = false
    scene.add(selectionRing)

    sceneRefs.current = {
      renderer,
      scene,
      camera,
      controls,
      earthMat,
      atmosMesh,
      atmosMat,
      cloudMesh,
      markersGroup,
      arcsGroup,
      selectionRing,
      markerBuckets: [],
      flyAnim: null,
    }

    controlsActionRef.current = {
      zoomIn: () => {
        const dist = camera.position.length()
        camera.position.setLength(Math.max(1.25, dist * 0.78))
      },
      zoomOut: () => {
        const dist = camera.position.length()
        camera.position.setLength(Math.min(4.4, dist * 1.25))
      },
      resetView: () => {
        sceneRefs.current.flyAnim = {
          startPos: camera.position.clone(),
          endPos: new THREE.Vector3(0.2, 0.65, 2.55),
          progress: 0,
        }
      },
    }

    // Throttled viewport bbox reporting on OrbitControls change
    let bboxTimer: number | null = null
    const handleControlsChange = () => {
      const dist = camera.position.length()
      const approxZoom = THREE.MathUtils.clamp((4.5 - dist) * 1.4, 0.6, 8.0)
      zoomRef.current = approxZoom

      if (bboxTimer !== null) window.clearTimeout(bboxTimer)
      bboxTimer = window.setTimeout(() => {
        const centerGeo = vector3ToLatLon(camera.position)
        const spanLat = Math.min(90, Math.max(12, (dist - 1.0) * 44))
        const spanLon = Math.min(180, spanLat * 1.45)
        if (dist > 2.3) {
          setViewport({ lamin: -90, lamax: 90, lomin: -180, lomax: 180 }, approxZoom)
        } else {
          setViewport(
            {
              lamin: Math.max(-90, centerGeo.lat - spanLat),
              lamax: Math.min(90, centerGeo.lat + spanLat),
              lomin: ((centerGeo.lon - spanLon + 540) % 360) - 180,
              lomax: ((centerGeo.lon + spanLon + 540) % 360) - 180,
            },
            approxZoom
          )
        }
      }, 280)
    }
    controls.addEventListener('change', handleControlsChange)

    // Pointer interaction (hover + click vs drag detection)
    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let downX = 0
    let downY = 0
    let hoverFramePending = false

    const getHitMarker = (clientX: number, clientY: number): NormalizedEvent | null => {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)

      for (const bucket of sceneRefs.current.markerBuckets) {
        const hits = raycaster.intersectObject(bucket.mesh, false)
        if (hits.length > 0 && hits[0].instanceId !== undefined) {
          const ev = bucket.events[hits[0].instanceId]
          if (ev) return ev
        }
      }
      return null
    }

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX
      downY = e.clientY
    }

    const onPointerMove = (e: PointerEvent) => {
      if (hoverFramePending) return
      hoverFramePending = true
      requestAnimationFrame(() => {
        hoverFramePending = false
        const hit = getHitMarker(e.clientX, e.clientY)
        if (hit) {
          renderer.domElement.style.cursor = 'pointer'
          setHoveredInfo({ x: e.clientX, y: e.clientY, event: hit })
        } else {
          renderer.domElement.style.cursor = 'grab'
          setHoveredInfo(null)
        }
      })
    }

    const onPointerUp = (e: PointerEvent) => {
      const moved = Math.hypot(e.clientX - downX, e.clientY - downY)
      if (moved > 5) return

      const hit = getHitMarker(e.clientX, e.clientY)
      if (hit && !e.shiftKey) {
        selectEvent(hit)
        return
      }

      // Clicking Earth surface (or Shift+Click) explores that geographic location
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const earthHits = raycaster.intersectObject(earthMesh, false)
      if (earthHits.length > 0) {
        const { lat, lon } = vector3ToLatLon(earthHits[0].point)
        onExplorePoint(lat, lon)
      }
    }

    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    renderer.domElement.addEventListener('pointermove', onPointerMove)
    renderer.domElement.addEventListener('pointerup', onPointerUp)

    const onResize = () => {
      if (!container) return
      const w = container.clientWidth
      const h = container.clientHeight
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    }
    window.addEventListener('resize', onResize)

    let rafId = 0
    const clock = new THREE.Clock()

    const animate = () => {
      rafId = requestAnimationFrame(animate)
      const dt = Math.min(0.05, clock.getDelta())
      const elapsed = clock.elapsedTime

      // Smooth camera fly-to slerp
      const fly = sceneRefs.current.flyAnim
      if (fly) {
        fly.progress = Math.min(1, fly.progress + dt * 2.2)
        const eased = 1 - Math.pow(1 - fly.progress, 3)
        const dirStart = fly.startPos.clone().normalize()
        const dirEnd = fly.endPos.clone().normalize()
        const r = THREE.MathUtils.lerp(fly.startPos.length(), fly.endPos.length(), eased)
        const blendedDir = new THREE.Vector3().lerpVectors(dirStart, dirEnd, eased).normalize()
        camera.position.copy(blendedDir.multiplyScalar(r))
        if (fly.progress >= 1) sceneRefs.current.flyAnim = null
      }

      if (cloudMesh.visible) {
        cloudMesh.rotation.y += dt * 0.008
      }

      if (selectionRing.visible) {
        const s = 1.0 + 0.22 * Math.sin(elapsed * 4.5)
        selectionRing.scale.set(s, s, 1)
      }

      controls.update()
      renderer.render(scene, camera)
    }
    animate()

    return () => {
      cancelAnimationFrame(rafId)
      if (bboxTimer !== null) window.clearTimeout(bboxTimer)
      window.removeEventListener('resize', onResize)
      controls.removeEventListener('change', handleControlsChange)
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('pointermove', onPointerMove)
      renderer.domElement.removeEventListener('pointerup', onPointerUp)
      controls.dispose()
      starGeo.dispose()
      starMat.dispose()
      earthGeo.dispose()
      earthMat.dispose()
      gratGeo.dispose()
      gratMat.dispose()
      cloudGeo.dispose()
      cloudMat.dispose()
      atmosGeo.dispose()
      atmosMat.dispose()
      ringGeo.dispose()
      ringMat.dispose()
      dayTex.dispose()
      nightTex.dispose()
      specTex.dispose()
      cloudTex.dispose()
      renderer.dispose()
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement)
      }
    }
  }, [])

  // Sync visual toggles & solar direction
  useEffect(() => {
    const refs = sceneRefs.current
    if (refs.controls) refs.controls.autoRotate = autoRotate
    if (refs.controls) refs.controls.autoRotateSpeed = 0.45
    if (refs.cloudMesh) refs.cloudMesh.visible = showClouds
    if (refs.atmosMesh) refs.atmosMesh.visible = showAtmosphere

    const refDate = replayMode ? new Date(replayTimestamp) : new Date()
    const validDate = Number.isNaN(refDate.getTime()) ? new Date() : refDate
    const sunDir = getSunDirection(validDate)
    if (refs.earthMat) {
      refs.earthMat.uniforms.uSunDir.value.copy(sunDir)
      refs.earthMat.uniforms.uUseDayNight.value = showDayNight ? 1.0 : 0.0
    }
    if (refs.atmosMat) {
      refs.atmosMat.uniforms.uSunDir.value.copy(sunDir)
      refs.atmosMat.uniforms.uUseDayNight.value = showDayNight ? 1.0 : 0.0
    }
  }, [autoRotate, showDayNight, showClouds, showAtmosphere, replayMode, replayTimestamp])

  // Smooth camera transition on flyTo
  useEffect(() => {
    if (!cameraTarget || !sceneRefs.current.camera) return
    const dist = cameraTarget.distance ?? 2.0
    const endPos = latLonToVector3(cameraTarget.lat, cameraTarget.lon, dist)
    sceneRefs.current.flyAnim = {
      startPos: sceneRefs.current.camera.position.clone(),
      endPos,
      progress: 0,
    }
  }, [cameraTarget])

  // Highlight selected event with orbital pulse ring
  useEffect(() => {
    const ring = sceneRefs.current.selectionRing
    if (!ring) return
    if (!selectedEvent) {
      ring.visible = false
      return
    }
    const altOffset =
      selectedEvent.altitude_km && selectedEvent.altitude_km > 0
        ? Math.min(0.14, selectedEvent.altitude_km * 0.00022)
        : 0.006
    const pos = latLonToVector3(selectedEvent.lat, selectedEvent.lon, EARTH_RADIUS + altOffset + 0.003)
    ring.position.copy(pos)
    ring.lookAt(pos.clone().multiplyScalar(2))
    ring.visible = true
  }, [selectedEvent])

  // Offload marker clustering & trajectory extraction to Web Worker
  useEffect(() => {
    const worker = new Worker(new URL('../workers/clusterWorker.ts', import.meta.url), {
      type: 'module',
    })
    workerRef.current = worker

    worker.onmessage = (
      e: MessageEvent<{
        requestId: number
        markers: NormalizedEvent[]
        flightArcs: Array<{ id: string; trajectory: number[][]; severity: number }>
        issTrack: number[][] | null
      }>
    ) => {
      if (e.data.requestId !== workerReqIdRef.current) return
      rebuildSceneLayers(e.data.markers, e.data.flightArcs, e.data.issTrack)
    }

    return () => {
      worker.terminate()
      workerRef.current = null
    }
  }, [])

  // Dispatch layer data to worker whenever telemetry or enabled layers change
  useEffect(() => {
    const worker = workerRef.current
    if (!worker) return

    const activeLayerIds = (Object.keys(enabledLayers) as LayerId[]).filter((l) => enabledLayers[l])

    let sourceByLayer = eventsByLayer
    if (replayMode && replayData) {
      const grouped: Partial<Record<LayerId, NormalizedEvent[]>> = {}
      for (const ev of replayData.events) {
        if (!grouped[ev.layer]) grouped[ev.layer] = []
        grouped[ev.layer]!.push(ev)
      }
      sourceByLayer = grouped
    }

    workerReqIdRef.current += 1
    worker.postMessage({
      requestId: workerReqIdRef.current,
      eventsByLayer: sourceByLayer,
      enabledLayers: activeLayerIds,
      zoom: zoomRef.current,
      maxPerLayer,
    })
  }, [eventsByLayer, enabledLayers, maxPerLayer, replayMode, replayData])

  const rebuildSceneLayers = (
    markers: NormalizedEvent[],
    flightArcs: Array<{ id: string; trajectory: number[][]; severity: number }>,
    issTrack: number[][] | null
  ) => {
    const { markersGroup, arcsGroup } = sceneRefs.current
    if (!markersGroup || !arcsGroup) return

    // Dispose previous instanced meshes cleanly
    for (const bucket of sceneRefs.current.markerBuckets) {
      markersGroup.remove(bucket.mesh)
      bucket.mesh.geometry.dispose()
      ;(bucket.mesh.material as THREE.Material).dispose()
    }
    sceneRefs.current.markerBuckets = []

    while (arcsGroup.children.length > 0) {
      const obj = arcsGroup.children[0] as THREE.Line
      arcsGroup.remove(obj)
      obj.geometry?.dispose()
      ;(obj.material as THREE.Material)?.dispose()
    }

    // Group markers by layer so each category has a distinct geometric identity
    const grouped = new Map<LayerId, NormalizedEvent[]>()
    for (const ev of markers) {
      const arr = grouped.get(ev.layer) || []
      arr.push(ev)
      grouped.set(ev.layer, arr)
    }

    const dummy = new THREE.Object3D()
    const upVec = new THREE.Vector3(0, 1, 0)

    grouped.forEach((layerEvents, layerId) => {
      const cfg = LAYER_CONFIGS[layerId]
      let geo: THREE.BufferGeometry
      if (layerId === 'aviation' || layerId === 'maritime_ais') {
        // Directional chevron / cone pointing along heading
        geo = new THREE.ConeGeometry(0.0065, 0.018, 4)
        geo.rotateX(Math.PI / 2)
      } else if (layerId === 'wildfires' || layerId === 'volcanoes') {
        geo = new THREE.OctahedronGeometry(0.0075, 0)
      } else if (layerId === 'global_news') {
        geo = new THREE.BoxGeometry(0.0085, 0.0085, 0.015)
      } else if (layerId === 'iss_orbit') {
        geo = new THREE.OctahedronGeometry(0.019, 1)
      } else if (layerId === 'earthquakes') {
        geo = new THREE.SphereGeometry(0.0085, 10, 10)
      } else {
        geo = new THREE.CylinderGeometry(0.0065, 0.0065, 0.003, 12)
        geo.rotateX(Math.PI / 2)
      }

      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(cfg.color),
        transparent: true,
        opacity: layerId === 'weather' ? 0.72 : 0.92,
      })

      const instMesh = new THREE.InstancedMesh(geo, mat, layerEvents.length)
      instMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage)

      layerEvents.forEach((ev, idx) => {
        const altLift =
          layerId === 'iss_orbit'
            ? 0.095
            : layerId === 'aviation'
              ? 0.012 + Math.min(0.025, (ev.altitude_km || 8) * 0.0014)
              : 0.005

        const pos = latLonToVector3(ev.lat, ev.lon, EARTH_RADIUS + altLift)
        const normal = pos.clone().normalize()
        dummy.position.copy(pos)

        if ((layerId === 'aviation' || layerId === 'maritime_ais') && ev.heading != null) {
          // Orient along local North/East tangent plane according to true heading
          const north = upVec
            .clone()
            .sub(normal.clone().multiplyScalar(upVec.dot(normal)))
            .normalize()
          const east = new THREE.Vector3().crossVectors(north, normal).normalize()
          const rad = THREE.MathUtils.degToRad(ev.heading)
          const forward = north
            .clone()
            .multiplyScalar(Math.cos(rad))
            .add(east.clone().multiplyScalar(Math.sin(rad)))
            .normalize()
          const targetPt = pos.clone().add(forward)
          dummy.up.copy(normal)
          dummy.lookAt(targetPt)
        } else {
          dummy.up.copy(upVec)
          dummy.lookAt(pos.clone().multiplyScalar(2))
        }

        let scale = 1.0
        if (layerId === 'earthquakes') {
          scale = 0.65 + Math.min(2.6, Math.pow(Math.max(1, ev.magnitude || 2), 1.25) * 0.25)
        } else if (layerId === 'wildfires') {
          scale = 0.7 + ev.severity * 1.4
        } else if (layerId === 'aviation') {
          scale = 0.85
        } else if (layerId === 'natural_disasters') {
          scale = 1.35
        }
        dummy.scale.setScalar(scale)
        dummy.updateMatrix()
        instMesh.setMatrixAt(idx, dummy.matrix)
      })

      instMesh.instanceMatrix.needsUpdate = true
      markersGroup.add(instMesh)
      sceneRefs.current.markerBuckets.push({ layer: layerId, mesh: instMesh, events: layerEvents })
    })

    // Flight & Storm Trajectory Arcs
    if (showFlightArcs && flightArcs.length > 0) {
      const arcMat = new THREE.LineBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.24,
      })
      for (const arc of flightArcs) {
        const pts = buildGreatCircleArc(arc.trajectory, EARTH_RADIUS + 0.015, 0.008)
        if (pts.length < 2) continue
        const geo = new THREE.BufferGeometry().setFromPoints(pts)
        arcsGroup.add(new THREE.Line(geo, arcMat))
      }
    }

    // ISS Orbital Ground Track
    if (issTrack && issTrack.length > 1) {
      const pts = buildGreatCircleArc(issTrack, EARTH_RADIUS + 0.092, 0.0)
      if (pts.length >= 2) {
        const issGeo = new THREE.BufferGeometry().setFromPoints(pts)
        const issMat = new THREE.LineBasicMaterial({
          color: 0xe2e8f0,
          transparent: true,
          opacity: 0.55,
        })
        arcsGroup.add(new THREE.Line(issGeo, issMat))
      }
    }
  }

  return (
    <div ref={containerRef} className="relative w-full h-full select-none overflow-hidden bg-[#04060A]">
      {hoveredInfo && (
        <div
          className="pointer-events-none fixed z-40 px-2.5 py-1.5 rounded border border-white/15 bg-[#0A0E16]/90 backdrop-blur-md shadow-xl text-xs"
          style={{
            left: Math.min(window.innerWidth - 240, hoveredInfo.x + 14),
            top: Math.max(56, hoveredInfo.y - 12),
          }}
        >
          <div className="flex items-center gap-1.5">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: LAYER_CONFIGS[hoveredInfo.event.layer].color }}
            />
            <span className="font-medium text-white truncate max-w-[200px]">
              {hoveredInfo.event.title}
            </span>
          </div>
          {hoveredInfo.event.subtitle && (
            <div className="text-[11px] text-slate-400 truncate max-w-[220px] mt-0.5">
              {hoveredInfo.event.subtitle}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
