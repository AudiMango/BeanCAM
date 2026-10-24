// A disposable worker keeps malformed/expensive STEP parsing off the web server.
const { parentPort, workerData } = require('node:worker_threads');
require('occt-import-js')()
  .then((occt) => {
    const result = occt.ReadStepFile(new Uint8Array(workerData), {
      linearUnit: 'millimeter',
      linearDeflectionType: 'absolute_value',
      linearDeflection: 0.025,
      angularDeflection: 0.15,
    });
    if (!result.success || !result.meshes?.length)
      throw new Error('This STEP could not be read. Export a solid STEP model and try again.');
    let count = 0;
    const meshes = result.meshes.map((m) => {
      count += m.index.array.length / 3;
      if (count > 500000)
        throw new Error(
          'Model exceeds the 500,000 triangle preview limit. Download the STEP to inspect it in CAD.',
        );
      return {
        positions: m.attributes.position.array,
        normals: m.attributes.normal?.array,
        indices: m.index.array,
      };
    });
    if (!count)
      throw new Error(
        'The STEP contains no renderable solid geometry. Export a solid model and try again.',
      );
    parentPort.postMessage({ meshes });
  })
  .catch((error) => parentPort.postMessage({ error: error.message }));
