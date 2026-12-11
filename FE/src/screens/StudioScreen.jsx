import React, { useState, useEffect, useRef, useCallback } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import RightSidebar from '../components/RightSidebar';
import {
  createStudioEnvironment, createStudioOrbitControls, computeGlazeSurface, computePhotoSurface,
  disposeMaterial, disposeObject3D,
} from '../components/CeramicCanvas3D';
import { useDesign } from '../contexts/DesignContext';
import { useToast } from '../contexts/ToastContext';
import { useNavigation } from '../contexts/NavigationContext';
import { useScrollReveal } from '../hooks/useScrollReveal';
import Button from '../ui/Button';
import { createCeramicTextureCanvas, imageCache } from '../utils/ceramicTextureGenerator';
import { createCeramicGeometry, createMugHandleGeometry } from '../utils/orthographicRenderer';
import { createRadialShadowCanvas, createContactShadowCanvas } from '../utils/shadowCanvas';

const DEFAULT_DISTANCE = 4.6;

export default function StudioScreen() {
  const [showRightSidebar, setShowRightSidebar] = useState(true);
  const [isRotating, setIsRotating] = useState(true);
  const [zoomLevel, setZoomLevel] = useState(100);
  const [modelScale, setModelScale] = useState(1);

  const {
    modelType,
    glazeColor,
    glazeRoughness,
    glazeName,
    pattern,
    patternImage,
    patternTransform,
    setPatternTransform,
    customText,
    textTransform,
    setTextTransform,
    interactionMode,
    setInteractionMode,
    activeElement,
    setActiveElement,
    customLathePoints,
    customGlbUrl,
    selectedProduct,
    isAiDeconstructing,
  } = useDesign();
  const { showToast } = useToast();
  const { setActiveTab } = useNavigation();

  const hasSelectedProduct = !!selectedProduct;
  const hasAnyDesign = hasSelectedProduct || !!customLathePoints || !!customGlbUrl || !!patternImage;
  const containerRef = useRef(null);
  useScrollReveal(containerRef);

  const mountRef = useRef(null);
  const sceneRef = useRef(null);
  const cameraRef = useRef(null);
  const rendererRef = useRef(null);
  const rotationGroupRef = useRef(null);
  const ceramicMeshRef = useRef(null);
  const handleMeshRef = useRef(null);
  const shadowMeshRef = useRef(null);
  const contactMeshRef = useRef(null);
  const textureMapRef = useRef(null);
  const handleTextureMapRef = useRef(null);
  const controlsRef = useRef(null);
  const modelScaleRef = useRef(modelScale);
  const baseCentreRef = useRef(new THREE.Vector3(0, 0.05, 0));
  const baseRadiusRef = useRef(1.5);
  const baseGeometryRef = useRef(null);

  const [isAltPressed, setIsAltPressed] = useState(false);

  const patternRef = useRef(pattern);
  useEffect(() => { patternRef.current = pattern; }, [pattern]);

  const patternImageRef = useRef(patternImage);
  useEffect(() => { patternImageRef.current = patternImage; }, [patternImage]);

  const patternTransformRef = useRef(patternTransform);
  useEffect(() => { patternTransformRef.current = patternTransform; }, [patternTransform]);

  const setPatternTransformRef = useRef(setPatternTransform);
  useEffect(() => { setPatternTransformRef.current = setPatternTransform; }, [setPatternTransform]);

  const customTextRef = useRef(customText);
  useEffect(() => { customTextRef.current = customText; }, [customText]);

  const textTransformRef = useRef(textTransform);
  useEffect(() => { textTransformRef.current = textTransform; }, [textTransform]);

  const setTextTransformRef = useRef(setTextTransform);
  useEffect(() => { setTextTransformRef.current = setTextTransform; }, [setTextTransform]);

  const interactionModeRef = useRef(interactionMode);
  useEffect(() => { interactionModeRef.current = interactionMode; }, [interactionMode]);

  const activeElementRef = useRef(activeElement);
  useEffect(() => { activeElementRef.current = activeElement; }, [activeElement]);

  const glazeRoughnessRef = useRef(glazeRoughness);
  useEffect(() => { glazeRoughnessRef.current = glazeRoughness; }, [glazeRoughness]);

  const updateTextureFast = useCallback(() => {
    const canvas = createCeramicTextureCanvas({
      glazeColor,
      glazeName,
      pattern: patternRef.current,
      patternImage: patternImageRef.current,
      patternTransform: patternTransformRef.current,
      rimStyle: 'brown',
      customText: customTextRef.current,
      textTransform: textTransformRef.current,
      modelType,
      width: 1024,
      height: 1024,
      latheProfile: customLathePoints,
      onImageLoaded: () => {
        if (textureMapRef.current) updateTextureFast();
      },
    });

    if (!textureMapRef.current) {
      textureMapRef.current = new THREE.CanvasTexture(canvas);
      textureMapRef.current.wrapS = THREE.RepeatWrapping;
      textureMapRef.current.wrapT = THREE.ClampToEdgeWrapping;
    } else {
      textureMapRef.current.image = canvas;
      textureMapRef.current.needsUpdate = true;
    }
    return textureMapRef.current;
  }, [glazeColor, glazeName, modelType, customLathePoints]);

  const updateHandleTexture = useCallback(() => {
    const canvas = createCeramicTextureCanvas({
      glazeColor,
      glazeName,
      pattern: 'none',
      patternImage: null,
      customText: '',
      rimStyle: 'none',
      modelType: 'mug',
      width: 512,
      height: 512,
    });
    if (!handleTextureMapRef.current) {
      handleTextureMapRef.current = new THREE.CanvasTexture(canvas);
      handleTextureMapRef.current.wrapS = THREE.RepeatWrapping;
      handleTextureMapRef.current.wrapT = THREE.ClampToEdgeWrapping;
    } else {
      handleTextureMapRef.current.image = canvas;
      handleTextureMapRef.current.needsUpdate = true;
    }
    return handleTextureMapRef.current;
  }, [glazeColor, glazeName]);

  const updateTextureFastRef = useRef(updateTextureFast);
  useEffect(() => { updateTextureFastRef.current = updateTextureFast; }, [updateTextureFast]);

  const updateHandleTextureRef = useRef(updateHandleTexture);
  useEffect(() => { updateHandleTextureRef.current = updateHandleTexture; }, [updateHandleTexture]);

  // Scene / renderer / ánh sáng / môi trường PBR / điều khiển camera.
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || window.innerWidth || 1;
    const height = container.clientHeight || window.innerHeight || 1;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 100);
    camera.position.set(0, 0.05 + 0.25, DEFAULT_DISTANCE);
    camera.lookAt(0, 0.05, 0);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ReinhardToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.touchAction = 'none';

    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    let envTarget = null;
    try {
      envTarget = createStudioEnvironment(renderer);
      scene.environment = envTarget.texture;
    } catch (err) {
      console.warn('[StudioScreen] Không tạo được môi trường PBR, dùng ánh sáng trực tiếp:', err?.message || err);
    }

    const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    scene.add(ambientLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
    keyLight.position.set(4, 5, 4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xffffff, 0.7);
    fillLight.position.set(-4, 3, -2);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffffff, 0.6);
    rimLight.position.set(0, -3, -4);
    scene.add(rimLight);

    const rotationGroup = new THREE.Group();
    rotationGroup.rotation.order = 'YXZ';
    rotationGroup.scale.setScalar(modelScaleRef.current);
    scene.add(rotationGroup);
    rotationGroupRef.current = rotationGroup;

    const shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(3.6, 3.6),
      new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(createRadialShadowCanvas()),
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      })
    );
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.y = -1.002;
    scene.add(shadowMesh);
    shadowMeshRef.current = shadowMesh;

    const contactMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.0, 2.0),
      new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(createContactShadowCanvas()),
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      })
    );
    contactMesh.rotation.x = -Math.PI / 2;
    contactMesh.position.y = -1.001;
    scene.add(contactMesh);
    contactMeshRef.current = contactMesh;

    const commit = (storeRef, setterRef) => (next) => {
      const store = storeRef.current;
      store.pending = next;
      if (store.timer) clearTimeout(store.timer);
      store.timer = setTimeout(() => {
        store.timer = null;
        if (store.pending && setterRef.current) setterRef.current(store.pending);
      }, 60);
    };
    const patternCommitRef = { timer: null, pending: null };
    const textCommitRef = { timer: null, pending: null };
    const commitPattern = commit(patternCommitRef, setPatternTransformRef);
    const commitText = commit(textCommitRef, setTextTransformRef);

    let textureRaf = 0;
    const scheduleTextureRefresh = () => {
      if (textureRaf) return;
      textureRaf = requestAnimationFrame(() => {
        textureRaf = 0;
        updateTextureFastRef.current?.();
      });
    };

    const controls = createStudioOrbitControls({
      domElement: renderer.domElement,
      camera,
      getGroup: () => rotationGroupRef.current,
      getHitMesh: () => ceramicMeshRef.current,
      intersectRecursive: true,
      getMode: () => interactionModeRef.current,
      getActiveElement: () => activeElementRef.current,
      getHasPattern: () => !!patternRef.current && patternRef.current !== 'none',
      getHasText: () => !!(customTextRef.current && customTextRef.current.trim()),
      getTransform: (kind) => (kind === 'text' ? textTransformRef.current : patternTransformRef.current),
      onDecalTransform: (kind, next) => {
        if (kind === 'text') {
          textTransformRef.current = next;
          scheduleTextureRefresh();
          commitText(next);
        } else {
          patternTransformRef.current = next;
          scheduleTextureRefresh();
          commitPattern(next);
        }
      },
      onAltChange: setIsAltPressed,
      onAutoRotateChange: setIsRotating,
      onZoomChange: setZoomLevel,
      onSnapshot: () => {
        if (!rendererRef.current) return;
        try {
          const url = rendererRef.current.domElement.toDataURL('image/png');
          const link = document.createElement('a');
          link.download = `tieu-ban-gom-${modelType}-${Date.now()}.png`;
          link.href = url;
          link.click();
          showToast('Đã chụp tiêu bản kết quả render vào máy!');
        } catch (_) {
          showToast('Không thể chụp ảnh từ canvas WebGL.', 'error');
        }
      },
      initialRadius: 1.5,
    });
    controlsRef.current = controls;
    // Geometry may have been built before the controls existed, so frame
    // whatever radius/centre we already know about.
    controls.setModelRadius(
      baseRadiusRef.current || 1.5,
      baseCentreRef.current,
      { fit: true, geometry: baseGeometryRef.current }
    );

    const clock = new THREE.Clock();
    let animationFrameId;
    const animate = () => {
      animationFrameId = requestAnimationFrame(animate);
      controls.update(clock.getDelta());
      renderer.render(scene, camera);
    };
    animate();

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      const newWidth = entry ? entry.contentRect.width : container.clientWidth;
      const newHeight = entry ? entry.contentRect.height : container.clientHeight;
      if (newWidth <= 0 || newHeight <= 0) return;
      camera.aspect = newWidth / newHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(newWidth, newHeight);
    });
    resizeObserver.observe(container);

    return () => {
      cancelAnimationFrame(animationFrameId);
      cancelAnimationFrame(textureRaf);
      clearTimeout(patternCommitRef.timer);
      clearTimeout(textCommitRef.timer);
      controls.dispose();
      resizeObserver.disconnect();
      while (rotationGroup.children.length > 0) {
        const child = rotationGroup.children[0];
        rotationGroup.remove(child);
        disposeObject3D(child, { disposeTextures: false });
      }
      disposeObject3D(shadowMesh);
      disposeObject3D(contactMesh);
      scene.remove(shadowMesh);
      scene.remove(contactMesh);
      if (textureMapRef.current) {
        textureMapRef.current.dispose();
        textureMapRef.current = null;
      }
      if (handleTextureMapRef.current) {
        handleTextureMapRef.current.dispose();
        handleTextureMapRef.current = null;
      }
      if (envTarget) {
        scene.environment = null;
        envTarget.dispose();
      }
      ceramicMeshRef.current = null;
      handleMeshRef.current = null;
      renderer.dispose();
      controlsRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      rendererRef.current = null;
      rotationGroupRef.current = null;
    };
    // Chỉ khởi tạo scene một lần cho mỗi lần mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dựng geometry: GLB từ AI hoặc phôi tham số theo dáng gốm.
  useEffect(() => {
    const group = rotationGroupRef.current;
    if (!group) return;

    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      disposeObject3D(child, { disposeTextures: false });
    }
    ceramicMeshRef.current = null;
    handleMeshRef.current = null;
    if (handleTextureMapRef.current) {
      handleTextureMapRef.current.dispose();
      handleTextureMapRef.current = null;
    }

    if (customGlbUrl) {
      const loader = new GLTFLoader();
      let cancelled = false;
      loader.load(
        customGlbUrl,
        (gltf) => {
          const target = rotationGroupRef.current;
          if (cancelled || !target) {
            disposeObject3D(gltf.scene);
            return;
          }
          const model = gltf.scene;

          const box = new THREE.Box3().setFromObject(model);
          const size = box.getSize(new THREE.Vector3());
          const maxDim = Math.max(size.x, size.y, size.z) || 1;
          model.scale.setScalar(2.0 / maxDim);

          const scaledBox = new THREE.Box3().setFromObject(model);
          const center = scaledBox.getCenter(new THREE.Vector3());
          model.position.x = -center.x;
          model.position.z = -center.z;
          model.position.y = -scaledBox.min.y - 1.0;

          const surface = computeGlazeSurface(glazeRoughnessRef.current);
          const texture = updateTextureFastRef.current();
          model.traverse((child) => {
            if (!child.isMesh) return;
            child.castShadow = true;
            child.receiveShadow = true;
            const bakedMap = child.material && child.material.map;
            if (bakedMap) {
              const mat = child.material;
              const photo = computePhotoSurface();
              mat.side = THREE.DoubleSide;
              mat.metalness = 0.02;
              mat.roughness = photo.roughness;
              mat.clearcoat = photo.clearcoat;
              mat.clearcoatRoughness = photo.clearcoatRoughness;
              mat.envMapIntensity = photo.envMapIntensity;
              if (mat.sheen !== undefined) mat.sheen = photo.sheen;
              if (mat.color) mat.color.set(0xffffff);
              mat.needsUpdate = true;
              child.userData.bakedPhoto = true;
            } else {
              disposeMaterial(child.material);
              child.material = new THREE.MeshPhysicalMaterial({
                map: texture,
                metalness: 0.02,
                roughness: surface.roughness,
                clearcoat: surface.clearcoat,
                clearcoatRoughness: surface.clearcoatRoughness,
                envMapIntensity: surface.envMapIntensity,
                side: THREE.DoubleSide,
              });
              child.userData.bakedPhoto = false;
            }
          });

          target.add(model);
          ceramicMeshRef.current = model;

          const groundedBox = new THREE.Box3().setFromObject(model);
          const footprintRadius = Math.max(groundedBox.max.x - groundedBox.min.x, 0.8) * 0.5;
          if (shadowMeshRef.current) {
            const s = Math.max(2.0, footprintRadius * 2.8);
            shadowMeshRef.current.scale.set(s, s, 1);
          }
          if (contactMeshRef.current) {
            const s = Math.max(1.3, footprintRadius * 2.2);
            contactMeshRef.current.scale.set(s, s, 1);
          }

          const sphere = new THREE.Sphere();
          groundedBox.getBoundingSphere(sphere);
          baseRadiusRef.current = sphere.radius || 1.5;
          baseCentreRef.current.copy(sphere.center);
          baseGeometryRef.current = ceramicMeshRef.current?.geometry || null;
          controlsRef.current?.setModelRadius(
            (sphere.radius || 1.5) * modelScaleRef.current,
            sphere.center.clone().multiplyScalar(modelScaleRef.current),
            { fit: true, geometry: baseGeometryRef.current }
          );
        },
        undefined,
        (err) => {
          console.warn('[StudioScreen] Không tải được GLB, dùng phôi tham số:', err?.message || err);
          if (!cancelled) buildParametric();
        }
      );
      return () => { cancelled = true; };
    }

    const buildParametric = () => {
      const surface = computeGlazeSurface(glazeRoughnessRef.current);
      const texture = updateTextureFastRef.current();

      const userProfile = customLathePoints || null;
      const mainGeometry = createCeramicGeometry(
        modelType,
        userProfile,
        null,
        userProfile ? { profileSpace: userProfile.profileSpace || 'raw' } : undefined
      );
      const handleGeometry = createMugHandleGeometry(modelType, userProfile);

      mainGeometry.computeBoundingBox();
      const shiftY = mainGeometry.boundingBox ? -mainGeometry.boundingBox.min.y - 1.0 : 0;
      mainGeometry.translate(0, shiftY, 0);
      if (handleGeometry) handleGeometry.translate(0, shiftY, 0);
      mainGeometry.computeBoundingBox();
      mainGeometry.computeBoundingSphere();

      const groundedBox = mainGeometry.boundingBox;
      const footprintRadius = groundedBox
        ? Math.max(Math.abs(groundedBox.max.x), Math.abs(groundedBox.min.x), 0.8)
        : 1.0;

      if (shadowMeshRef.current) {
        const s = Math.max(2.0, footprintRadius * 2.2);
        shadowMeshRef.current.scale.set(s, s, 1);
      }
      if (contactMeshRef.current) {
        const s = Math.max(1.3, footprintRadius * 1.8);
        contactMeshRef.current.scale.set(s, s, 1);
      }

      const mainMesh = new THREE.Mesh(
        mainGeometry,
        new THREE.MeshPhysicalMaterial({
          map: texture,
          metalness: 0.02,
          roughness: surface.roughness,
          clearcoat: surface.clearcoat,
          clearcoatRoughness: surface.clearcoatRoughness,
          envMapIntensity: surface.envMapIntensity,
        })
      );
      mainMesh.castShadow = true;
      mainMesh.receiveShadow = true;
      group.add(mainMesh);
      ceramicMeshRef.current = mainMesh;

      if (handleGeometry) {
        const handleMesh = new THREE.Mesh(
          handleGeometry,
          new THREE.MeshPhysicalMaterial({
            map: updateHandleTextureRef.current(),
            metalness: 0.02,
            roughness: surface.roughness,
            clearcoat: surface.clearcoat,
            clearcoatRoughness: surface.clearcoatRoughness,
            envMapIntensity: surface.envMapIntensity,
          })
        );
        handleMesh.castShadow = true;
        handleMesh.receiveShadow = true;
        group.add(handleMesh);
        handleMeshRef.current = handleMesh;
      }

      if (!mainGeometry.boundingBox) mainGeometry.computeBoundingBox();
      const sphere = mainGeometry.boundingSphere;
      const box = mainGeometry.boundingBox;
      if (sphere) {
        baseRadiusRef.current = sphere.radius || 1.5;
        baseCentreRef.current.copy(sphere.center);
      }
      baseGeometryRef.current = handleMeshRef.current?.geometry
        ? [mainGeometry, handleMeshRef.current.geometry]
        : mainGeometry;
      controlsRef.current?.setModelRadius(
        (sphere?.radius || 1.5) * modelScaleRef.current,
        (sphere?.center || new THREE.Vector3(0, 0.05, 0)).clone().multiplyScalar(modelScaleRef.current),
        { fit: true, geometry: baseGeometryRef.current }
      );
    };

    buildParametric();
    return undefined;
  }, [customGlbUrl, modelType, customLathePoints]);

  // Cập nhật men & họa tiết khi chỉnh màu, hoa văn hoặc chữ.
  useEffect(() => {
    const body = ceramicMeshRef.current;
    if (!body) return;
    const texture = updateTextureFast();
    const surface = computeGlazeSurface(glazeRoughness);
    const sheenColor = new THREE.Color(glazeColor).lerp(new THREE.Color(0xffffff), 0.08);

    const applySurface = (mat, keepBakedMap = false) => {
      if (!mat) return;
      if (mat.map && !keepBakedMap) mat.map = texture;
      const s = keepBakedMap ? computePhotoSurface() : surface;
      mat.roughness = s.roughness;
      mat.clearcoat = s.clearcoat;
      mat.clearcoatRoughness = s.clearcoatRoughness;
      mat.envMapIntensity = s.envMapIntensity;
      if (keepBakedMap) {
        if (mat.sheen !== undefined) mat.sheen = s.sheen;
      } else {
        mat.sheen = 0.15;
        if (mat.sheenColor) mat.sheenColor.copy(sheenColor);
      }
      mat.needsUpdate = true;
    };

    body.traverse((child) => {
      if (child.isMesh) applySurface(child.material, child.userData.bakedPhoto === true);
    });
    if (handleMeshRef.current && handleMeshRef.current.material) {
      const handleMat = handleMeshRef.current.material;
      updateHandleTexture();
      applySurface(handleMat);
    }
  }, [
    glazeColor, glazeRoughness, glazeName, pattern, patternImage,
    patternTransform, customText, textTransform, updateTextureFast, updateHandleTexture,
  ]);

  // Tỉ lệ mô hình từ thanh trượt "Kích thước".
  useEffect(() => {
    modelScaleRef.current = modelScale;
    if (rotationGroupRef.current) rotationGroupRef.current.scale.setScalar(modelScale);
    const sphere = ceramicMeshRef.current?.geometry?.boundingSphere;
    const currentRadius = sphere?.radius;
    if (currentRadius) {
      if (sphere.center) baseCentreRef.current.copy(sphere.center);
      controlsRef.current?.setModelScale(modelScale);
      controlsRef.current?.setModelRadius(
        currentRadius * modelScale,
        baseCentreRef.current.clone().multiplyScalar(modelScale)
      );
    }
  }, [modelScale]);

  // Bổ sung ảnh họa tiết vừa tải lên vào cache ảnh.
  useEffect(() => {
    if (!patternImage) return;
    const img = new Image();
    img.onload = () => {
      imageCache.set(patternImage, img);
      updateTextureFastRef.current?.();
    };
    img.src = patternImage;
  }, [patternImage]);

  const toggleAutoRotate = useCallback(() => {
    controlsRef.current?.toggleAutoRotate();
  }, []);

  const resetCamera = useCallback(() => {
    controlsRef.current?.reset();
  }, []);

  const fitCamera = useCallback(() => {
    controlsRef.current?.fit();
  }, []);

  // "Xem miệng" / "Xem đáy" orbit the camera over the rim / under the foot.
  // Rotating the model instead pivoted it around the world origin, which threw
  // tall vases out of frame and moved the shadow with them.
  const viewTop = () => {
    controlsRef.current?.setAutoRotate(false);
    controlsRef.current?.stopInertia();
    if (rotationGroupRef.current) rotationGroupRef.current.rotation.x = 0;
    controlsRef.current?.setElevation(1.35);
  };

  const viewBottom = () => {
    controlsRef.current?.setAutoRotate(false);
    controlsRef.current?.stopInertia();
    if (rotationGroupRef.current) rotationGroupRef.current.rotation.x = 0;
    controlsRef.current?.setElevation(-1.35);
  };

  const handleSnapshot = () => {
    if (!rendererRef.current) return;
    try {
      const dataUrl = rendererRef.current.domElement.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = `tieu-ban-gom-${modelType}-${Date.now()}.png`;
      link.href = dataUrl;
      link.click();
      showToast('Đã chụp tiêu bản kết quả render vào máy!');
    } catch (_) {
      showToast('Không thể chụp ảnh từ canvas WebGL.', 'error');
    }
  };

  const isDragMode = interactionMode === 'drag-pattern' || interactionMode === 'drag-text';

  return (
    <div ref={containerRef} className="relative w-full h-[100dvh] md:h-full flex-1 flex overflow-hidden bg-ceramic-cream select-none">
      <div className="absolute bottom-5 left-5 pointer-events-none hidden sm:flex flex-col gap-1.5 z-10">
        <div className="bg-ceramic-paper/80 backdrop-blur-md px-3 py-2 rounded-full border border-ceramic-border text-[11px] font-mono text-ceramic-warmGray shadow-paper flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-state-success animate-pulse" />
          <span>Kéo xoay 360° • Cuộn phóng to ({zoomLevel}%)</span>
        </div>
        <div className="bg-ceramic-paper/70 backdrop-blur-md px-3 py-1.5 rounded-full border border-ceramic-border/60 text-[10px] font-mono text-ceramic-slate shadow-paper hidden lg:flex items-center gap-2.5">
          <span><kbd className="px-1 py-0.5 bg-ceramic-paper border border-ceramic-border rounded text-[9px] font-bold">Alt</kbd> + kéo: di chuyển họa tiết</span>
          <span className="w-px h-3 bg-ceramic-border" />
          <span><kbd className="px-1 py-0.5 bg-ceramic-paper border border-ceramic-border rounded text-[9px] font-bold">R</kbd> đặt lại</span>
          <span className="w-px h-3 bg-ceramic-border" />
          <span><kbd className="px-1 py-0.5 bg-ceramic-paper border border-ceramic-border rounded text-[9px] font-bold">Space</kbd> xoay</span>
        </div>
      </div>

      <div className="relative flex-1 h-full min-w-0 flex flex-col">
        {showRightSidebar && (
          <button
            type="button"
            onClick={() => setShowRightSidebar(false)}
            className="
              absolute top-5 right-6 z-20
              bg-ceramic-paper/95 backdrop-blur-md hover:bg-ceramic-terracotta hover:text-ceramic-paper text-ceramic-charcoal
              p-2.5 border border-ceramic-border hover:border-ceramic-terracotta transition-all rounded-xl shadow-paper cursor-pointer
              flex items-center justify-center group focus-visible:ring-2 focus-visible:ring-ceramic-terracotta
            "
            title="Ẩn bảng tạo tác"
            aria-label="Ẩn bảng tạo tác"
          >
            <svg className="w-4 h-4 transition-transform group-hover:translate-x-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        )}

        {!showRightSidebar && (
          <button
            type="button"
            onClick={() => setShowRightSidebar(true)}
            className="
              absolute top-5 right-6 z-30
              px-3.5 py-2.5 bg-ceramic-paper/95 backdrop-blur-md border border-ceramic-border rounded-xl shadow-card
              text-ceramic-charcoal hover:bg-ceramic-cream hover:border-ceramic-terracotta flex items-center gap-2 text-xs font-medium
              transition-all group cursor-pointer focus-visible:ring-2 focus-visible:ring-ceramic-terracotta animate-in fade-in duration-200
            "
            title="Mở bảng điều khiển tạo tác"
            aria-label="Mở bảng điều khiển tạo tác"
          >
            <svg className="w-4 h-4 text-ceramic-slate group-hover:text-ceramic-terracotta transition-colors" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect width="18" height="18" x="3" y="3" rx="2" />
              <path d="M15 3v18" />
              <path d="m11 9-3 3 3 3" />
            </svg>
            <span className="font-mono text-[11px] uppercase tracking-wider font-semibold">Bảng tạo tác</span>
          </button>
        )}

        <div className="w-full flex-1 min-h-0 relative">
          {isAiDeconstructing && (
            <div className="absolute top-5 left-5 z-20 flex items-center gap-2.5 bg-ceramic-paper/95 backdrop-blur-md px-3.5 py-2 rounded-2xl border border-ceramic-terracotta/40 shadow-card text-xs font-mono text-ceramic-charcoal animate-in fade-in">
              <span className="w-2.5 h-2.5 rounded-full bg-ceramic-terracotta animate-ping flex-shrink-0" />
              <span className="font-semibold text-ceramic-terracotta">✦ AI Nghệ Nhân:</span>
              <span className="text-ceramic-slate">Đang bóc tách phôi 3D & hoa văn từ ảnh thật...</span>
            </div>
          )}
          {!isAiDeconstructing && (customLathePoints || patternImage) && (
            <div className="absolute top-5 left-5 z-20 hidden md:flex items-center gap-2.5 bg-ceramic-paper/90 backdrop-blur-md px-3 py-1.5 rounded-2xl border border-ceramic-border shadow-paper text-xs font-mono text-ceramic-charcoal animate-in fade-in">
              <span className="w-2 h-2 rounded-full bg-state-success flex-shrink-0" />
              <span className="font-semibold text-ceramic-charcoal">✦ AI Phôi Thực Tế:</span>
              <span className="text-ceramic-slate text-[11px]">
                {customLathePoints ? 'Biên dạng tiện độc bản' : 'Dáng gốm chuẩn'} • {patternImage ? 'Hoa văn bóc tách độc bản' : 'Men độc bản'}
              </span>
            </div>
          )}

          {(isAltPressed || isDragMode) && (
            <div className="absolute top-5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2.5 bg-ceramic-charcoal/92 text-ceramic-paper px-4 py-2 rounded-2xl shadow-card backdrop-blur-md text-xs font-mono border border-ceramic-paper/10 animate-in fade-in duration-200">
              <span className="w-2.5 h-2.5 rounded-full bg-state-success animate-pulse flex-shrink-0" />
              <span className="font-semibold text-ceramic-paper">
                {activeElement === 'text' || interactionMode === 'drag-text' ? '✍️ Di chuyển Chữ khắc' : '🎨 Di chuyển Hoa văn'}
              </span>
              <span className="hidden sm:inline text-[11px] text-ceramic-paper/80 border-l border-ceramic-paper/20 pl-2.5">
                Kéo chuột trên gốm để đặt vị trí (đáy mộc, lòng trong, miệng, thân)
              </span>
              {pattern !== 'none' && customText?.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    const next = (activeElement === 'pattern' && interactionMode !== 'drag-text') ? 'text' : 'pattern';
                    setActiveElement(next);
                    if (interactionMode !== 'orbit') {
                      setInteractionMode(next === 'pattern' ? 'drag-pattern' : 'drag-text');
                    }
                  }}
                  className="ml-1 px-2.5 py-1 bg-ceramic-paper/20 hover:bg-ceramic-paper/30 rounded-lg text-[10px] text-ceramic-paper transition-colors cursor-pointer font-semibold flex items-center gap-1"
                  title="Chuyển đổi đối tượng di chuyển trên gốm"
                >
                  <span>Đổi sang:</span>
                  <span className="text-ceramic-terracotta font-bold">{activeElement === 'pattern' ? '✍️ Chữ' : '🎨 Hoa văn'}</span>
                </button>
              )}
            </div>
          )}

          <div
            ref={mountRef}
            className={`absolute inset-0 w-full h-full ${isAltPressed || isDragMode
              ? 'cursor-crosshair active:cursor-crosshair'
              : 'cursor-grab active:cursor-grabbing'
              }`}
          />

          {!hasAnyDesign && (
            <div className="absolute inset-0 bg-ceramic-paper/70 backdrop-blur-sm flex items-center justify-center z-30">
              <div className="text-center space-y-5 max-w-sm px-6">
                <div className="text-3xl text-ceramic-terracotta font-editorial">●</div>
                <div className="space-y-2">
                  <h4 className="font-editorial text-xl font-bold text-ceramic-charcoal">
                    Chưa chọn sản phẩm gốm
                  </h4>
                  <p className="text-xs text-ceramic-slate font-body">
                    Hãy chọn một mẫu gốm từ Thư viện, tạo mới qua AI Creator,
                    hoặc nhấn nút bên dưới để chuyển đến Thư viện mẫu.
                  </p>
                </div>
                <div className="flex gap-2 justify-center">
                  <Button variant="primary" size="sm" onClick={() => setActiveTab('gallery')}>
                    Chọn từ Thư viện
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setActiveTab('ai-co-creator')}>
                    Tạo bởi AI
                  </Button>
                </div>
              </div>
            </div>
          )}

          {isAiDeconstructing && (
            <div className="absolute inset-0 bg-ceramic-paper/80 backdrop-blur-sm flex items-center justify-center z-30">
              <div className="text-center space-y-4 max-w-sm px-6">
                <div className="w-12 h-12 mx-auto text-ceramic-terracotta animate-spin border-3 border-ceramic-terracotta border-t-transparent rounded-full" />
                <div className="space-y-1.5">
                  <h4 className="font-editorial text-lg font-bold text-ceramic-charcoal">
                    Đang đúc phôi 3D từ ảnh
                  </h4>
                  <p className="text-xs text-ceramic-slate font-body">
                    Hệ thị giác đang tách nền, đo biên dạng và áp men thật từ ảnh gốc.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Thanh công cụ khung nhìn 3D */}
          <div className="absolute bottom-5 right-5 flex flex-wrap items-center gap-1.5 bg-ceramic-paper/92 backdrop-blur-md px-3 py-1.5 rounded-2xl border border-ceramic-border shadow-card text-xs font-mono text-ceramic-charcoal z-10 max-w-[calc(100%-2.5rem)]">
            <span
              className="px-2 py-1 text-[10px] font-bold tabular-nums text-ceramic-slate border-r border-ceramic-border/60"
              title="Mức phóng hiện tại"
            >
              {zoomLevel}%
            </span>

            <button
              type="button"
              onClick={toggleAutoRotate}
              title="Bật/Tắt xoay tự động 360 độ (Space)"
              className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer font-semibold ${isRotating
                ? 'bg-ceramic-terracotta text-ceramic-paper shadow-paper'
                : 'hover:bg-ceramic-beige text-ceramic-slate'
                }`}
            >
              {isRotating ? 'Đang xoay 360°' : 'Tạm dừng xoay'}
            </button>

            <button
              type="button"
              onClick={fitCamera}
              title="Thu phóng vừa khung nhìn"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all text-ceramic-slate cursor-pointer"
            >
              Vừa khung
            </button>

            <button
              type="button"
              onClick={resetCamera}
              title="Đặt lại góc nhìn chính diện (R)"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all text-ceramic-slate cursor-pointer"
            >
              Chính diện
            </button>

            <button
              type="button"
              onClick={viewTop}
              title="Soi thẳng miệng gốm & lòng bên trong"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all text-ceramic-slate cursor-pointer"
            >
              Xem miệng
            </button>

            <button
              type="button"
              onClick={viewBottom}
              title="Soi thẳng đáy gốm & dấu khắc chân mộc"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all text-ceramic-slate cursor-pointer"
            >
              Xem đáy
            </button>

            <button
              type="button"
              onClick={handleSnapshot}
              title="Chụp ảnh render độ nét cao về máy"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all text-ceramic-slate flex items-center gap-1 cursor-pointer"
            >
              <span>Chụp ảnh</span>
            </button>
          </div>
        </div>
      </div>

      <div
        className={`
          h-full flex-shrink-0 z-20 transition-all duration-300 ease-in-out
          ${showRightSidebar ? 'w-84 md:w-96 translate-x-0 opacity-100' : 'w-0 translate-x-full opacity-0 pointer-events-none overflow-hidden'}
        `}
      >
        <RightSidebar
          onClose={() => setShowRightSidebar(false)}
          modelScale={modelScale}
          onModelScaleChange={setModelScale}
          onGetSnapshot={() => {
            if (!rendererRef.current) return null;
            try {
              return rendererRef.current.domElement.toDataURL('image/png');
            } catch (_) {
              return null;
            }
          }}
        />
      </div>
    </div>
  );
}
