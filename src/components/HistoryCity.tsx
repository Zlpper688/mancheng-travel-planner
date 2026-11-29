"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { VisitedPlace } from "@/lib/journal";

const CITY_COLORS = [0x6da98a, 0xd58b61, 0xd4b66f, 0x7897ad, 0xb77b79];

export default function HistoryCity({ places }: { places: VisitedPlace[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
      });
    } catch (error) {
      console.error("无法初始化旅行历史 3D 场景", error);
      setUnavailable(true);
      return;
    }

    setUnavailable(false);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x1d302d, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x1d302d, 18, 38);
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
    camera.position.set(8, 8, 11);
    camera.lookAt(0, 0, 0);

    scene.add(new THREE.HemisphereLight(0xffedcf, 0x38524a, 2.2));
    const keyLight = new THREE.DirectionalLight(0xffdfb5, 3.2);
    keyLight.position.set(-5, 10, 7);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0x9bc7cf, 1.4);
    fillLight.position.set(6, 5, -6);
    scene.add(fillLight);

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(12, 64),
      new THREE.MeshStandardMaterial({
        color: 0x30443d,
        roughness: 0.95,
        metalness: 0,
      }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.08;
    scene.add(ground);

    const city = new THREE.Group();
    scene.add(city);
    const columns = Math.max(1, Math.ceil(Math.sqrt(places.length)));
    const rows = Math.ceil(places.length / columns);
    places.forEach((place, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const cube = new THREE.Mesh(
        new THREE.BoxGeometry(0.92, 0.92, 0.92),
        new THREE.MeshStandardMaterial({
          color: CITY_COLORS[index % CITY_COLORS.length],
          roughness: 0.48,
          metalness: 0.04,
        }),
      );
      cube.position.set(
        (column - (columns - 1) / 2) * 1.35,
        0.48,
        (row - (rows - 1) / 2) * 1.35,
      );
      cube.userData.placeId = place.id;
      city.add(cube);

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(cube.geometry),
        new THREE.LineBasicMaterial({
          color: 0xffe6c6,
          transparent: true,
          opacity: 0.48,
        }),
      );
      edges.position.copy(cube.position);
      city.add(edges);
    });

    let frame = 0;
    let pointerX: number | null = null;
    let pointerY: number | null = null;
    const resize = () => {
      const { clientWidth, clientHeight } = canvas.parentElement ?? canvas;
      if (!clientWidth || !clientHeight) return;
      renderer.setSize(clientWidth, clientHeight, false);
      camera.aspect = clientWidth / clientHeight;
      camera.updateProjectionMatrix();
    };
    const animate = () => {
      frame = window.requestAnimationFrame(animate);
      city.rotation.y += 0.0012;
      renderer.render(scene, camera);
    };
    const onPointerDown = (event: PointerEvent) => {
      pointerX = event.clientX;
      pointerY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (pointerX === null || pointerY === null) return;
      city.rotation.y += (event.clientX - pointerX) * 0.008;
      city.rotation.x = THREE.MathUtils.clamp(
        city.rotation.x + (event.clientY - pointerY) * 0.004,
        -0.35,
        0.35,
      );
      pointerX = event.clientX;
      pointerY = event.clientY;
    };
    const onPointerUp = () => {
      pointerX = null;
      pointerY = null;
    };
    const observer = new ResizeObserver(resize);
    if (canvas.parentElement) observer.observe(canvas.parentElement);
    window.addEventListener("resize", resize);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    resize();
    animate();

    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material)
            ? object.material
            : [object.material];
          materials.forEach((material) => material.dispose());
        }
      });
      renderer.dispose();
    };
  }, [places]);

  return (
    <>
      <canvas
        ref={canvasRef}
        aria-label={`由 ${places.length} 次景点打卡组成的 3D 旅行城市`}
        className="absolute inset-0 h-full w-full cursor-grab touch-none active:cursor-grabbing"
      />
      {unavailable ? (
        <div className="absolute inset-0 grid place-items-center bg-[#1d302d] px-6 text-center text-paper">
          <p>当前浏览器无法启动 3D 视图，打卡记录仍已保存在旅行历史中。</p>
        </div>
      ) : null}
    </>
  );
}
