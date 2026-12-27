import { HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix4, type Object3D, PerspectiveCamera, Plane, type Scene, Vector3, Vector4, WebGLRenderTarget, type WebGLRenderer } from 'three';

/** The scene upside down in the plane y = 0, small and with mip levels so rough surfaces can read it blurred. */
export class PlanarReflection {
  readonly target: WebGLRenderTarget;
  /** World position to texture coordinates. */
  readonly matrix = { value: new Matrix4() };
  private readonly cam = new PerspectiveCamera();
  private readonly clip = new Vector4();
  private readonly plane = new Plane();
  private readonly q = new Vector4();

  constructor(private readonly height: number) {
    this.target = new WebGLRenderTarget(height * 2, height, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
  }

  render(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, hide: Object3D[]): void {
    const c = this.cam;
    const w = Math.round(this.height * Math.min(2.2, camera.aspect));
    if (this.target.width !== w) this.target.setSize(w, this.height);
    camera.updateMatrixWorld();
    // Mirror the eye, what it looks at and its up vector.
    c.position.setFromMatrixPosition(camera.matrixWorld).setY(-camera.position.y);
    camera.getWorldDirection(_v);
    _v.y *= -1;
    c.up.set(0, 1, 0);
    c.lookAt(_v.add(c.position));
    c.near = camera.near;
    c.far = camera.far;
    c.fov = camera.fov;
    c.aspect = camera.aspect;
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    this.matrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    // Tilt the near plane onto the ground so nothing below it shows.
    this.plane.setFromNormalAndCoplanarPoint(UP, ORIGIN).applyMatrix4(c.matrixWorldInverse);
    this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const p = c.projectionMatrix.elements;
    this.q.set((Math.sign(this.clip.x) + p[8]!) / p[0]!, (Math.sign(this.clip.y) + p[9]!) / p[5]!, -1, (1 + p[10]!) / p[14]!);
    this.clip.multiplyScalar(2 / this.clip.dot(this.q));
    p[2] = this.clip.x;
    p[6] = this.clip.y;
    p[10] = this.clip.z + 1 - 0.002;
    p[14] = this.clip.w;

    const shown = hide.map((o) => o.visible);
    hide.forEach((o) => (o.visible = false));
    const prev = renderer.getRenderTarget();
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, c);
    renderer.setRenderTarget(prev);
    renderer.shadowMap.autoUpdate = shadows;
    hide.forEach((o, i) => (o.visible = shown[i]!));
  }
  dispose(): void {
    this.target.dispose();
  }
}
const _v = new Vector3();
const UP = new Vector3(0, 1, 0);
const ORIGIN = new Vector3();
