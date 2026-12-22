import type { ForceSpec } from '@empire/domain';
import { Cinematic } from '../scene3d/cinematic.js';
import { ParadeView } from './parade-view.js';

interface ParadeSceneProps {
  force: ForceSpec;
  onDone: () => void;
}

export default function ParadeScene({ force, onDone }: ParadeSceneProps) {
  return (
    <Cinematic
      label={`The army of ${force.name} marches out`}
      build={(canvas) => new ParadeView(canvas, force, force.king !== false)}
      doneLabel="To war"
      onDone={onDone}
    />
  );
}
