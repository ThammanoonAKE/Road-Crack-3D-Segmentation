// Minimal typing for the parts of GaussianSplats3D 0.4.7 this app uses.
declare module "@mkkellogg/gaussian-splats-3d" {
  export const SceneRevealMode: { Default: 0; Gradual: 1; Instant: 2 };

  interface Vec3 {
    x: number;
    y: number;
    z: number;
    set(x: number, y: number, z: number): Vec3;
    fromArray(a: ArrayLike<number>): Vec3;
    clone(): Vec3;
    /** From normalised device coordinates to the world, through the camera. */
    unproject(camera: Camera): Vec3;
  }

  interface Camera {
    position: Vec3;
    up: Vec3;
    /** The vertical field of view, in degrees. */
    fov: number;
    updateMatrixWorld(): void;
  }

  interface OrbitControls {
    target: Vec3;
    autoRotate: boolean;
    autoRotateSpeed: number;
    enableDamping: boolean;
    update(): void;
  }

  interface DataTexture {
    data: Uint32Array;
    texture: { needsUpdate: boolean };
  }

  export class Viewer {
    constructor(options: Record<string, unknown>);
    camera: Camera;
    controls: OrbitControls | null;
    devicePixelRatio: number;
    renderer: { setPixelRatio(ratio: number): void; domElement: HTMLCanvasElement };
    splatMesh: {
      devicePixelRatio: number;
      getSplatCount(): number;
      /** Where Gaussian `index` is, in the scene, into `out`. */
      getSplatCenter(index: number, out: Vec3): void;
      getSplatDataTextures(): { baseData: { colors: Uint8Array }; centerColors: DataTexture };
    };
    keyDownListener: ((e: KeyboardEvent) => void) | null;
    addSplatScene(
      path: string,
      options: {
        showLoadingUI?: boolean;
        progressiveLoad?: boolean;
        onProgress?: (percent: number, label: string, status: number) => void;
      },
    ): Promise<void>;
    start(): void;
    dispose(): Promise<void>;
  }
}
