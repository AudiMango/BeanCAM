// A disposable worker keeps malformed/expensive STEP parsing off the web server.
// Messages finish a sentence: the server puts the file name in front.
const { parentPort, workerData } = require('node:worker_threads');
const unreadable = 'could not be read. Export a solid STEP model and try again.';
class Reason extends Error {}
require('occt-import-js')()
  .then((occt) => {
    const result = occt.ReadStepFile(new Uint8Array(workerData), {
      linearUnit: 'millimeter',
      linearDeflectionType: 'absolute_value',
      linearDeflection: 0.025,
      angularDeflection: 0.15,
    });
    if (!result.success || !result.meshes?.length)
      throw new Reason(unreadable);
    let count = 0;
    const meshes = result.meshes.map((m) => {
      count += m.index.array.length / 3;
      if (count > 500000)
        throw new Reason(
          'is too detailed to show (over 500,000 triangles). Export a simpler STEP model and try again.',
        );
      return {
        positions: m.attributes.position.array,
        normals: m.attributes.normal?.array,
        indices: m.index.array,
      };
    });
    if (!count)
      throw new Reason('has no solid geometry. Export a solid STEP model and try again.');
    parentPort.postMessage({ meshes });
  })
  .catch((error) => parentPort.postMessage({ error: error instanceof Reason ? error.message : unreadable }));
