import { Cinematic } from '../scene3d/cinematic.js';
import { NavalView, type NavalForces } from './naval-view.js';

interface NavalSceneProps extends NavalForces {
  onDone: () => void;
}

export default function NavalScene({ onDone, ...forces }: NavalSceneProps) {
  return (
    <Cinematic
      label="Naval assault"
      build={(canvas) => new NavalView(canvas, forces)}
      doneLabel="Join the battle on land"
      onDone={onDone}
    />
  );
}
