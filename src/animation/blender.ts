import { smooth } from '../utils/math';
import { BodyPose } from './bodyPose';

/** Cross-fades out of whatever pose was showing when a new motion began. */
export class PoseBlender {
  readonly out = new BodyPose();
  private readonly from = new BodyPose();
  private t = 1;
  private dur = 1;
  start(seconds: number): void {
    this.from.copy(this.out);
    this.t = 0;
    this.dur = seconds;
  }
  update(dt: number, target: BodyPose): BodyPose {
    this.t += dt;
    const k = smooth(this.t / this.dur);
    if (k >= 1) this.out.copy(target);
    else this.out.blend(this.from, target, k);
    return this.out;
  }
}
