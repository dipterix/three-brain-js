import { Vector3 } from 'three';
import { asArray } from '../utils/asArray.js';
import { decodeEmbeddedBlob } from './EmbeddedData.js';
import { ControllerBookmarkPlugin } from '../plugins/ControllerBookmarkPlugin.js';
import { ElectrodeCoordinateHandler } from '../formats/ElectrodeCoordinateHandler.js';

/**
 * The threeBrain viewer document, version 1
 * =========================================
 *
 * What a viewer shows, as one JSON object: the scene the page started with,
 * the files someone dropped on it since, and how it looked. "Download Viewer
 * (HTML)" (`formats/exportViewerHTML.js`) writes one into the page it saves,
 * and that page applies it when it loads (`ViewerApp.updateData`, through
 * `settings.document`).
 *
 *   {
 *     "format"    : "threebrain.document",
 *     "version"   : 1,
 *     "title"     : "yael_demo_001",
 *     "created"   : "2026-12-11T18:00:00.000Z",
 *     "generator" : { "name": "threeBrain", "version": "1.0.0", "buildTime": "..." },
 *     "preview"   : "data:image/png;base64,...",
 *     "scene"     : {
 *       "targetSubject" : "yael_demo_001",
 *       "subjects"      : {
 *         "yael_demo_001" : { "tkrRAS_Scanner": [ 16 numbers ], "tkrRAS_MNI305": [ 16 numbers ] }
 *       },
 *       "base"          : {
 *         "widget" : { "data_filename": "config_02b0.json", "settings": { ... } },
 *         "files"  : { "config_02b0.json": "s1", "yael_demo_001/surf/lh.pial": "s2" }
 *       }
 *     },
 *     "assets"    : {
 *       "s1" : { "name": "config_02b0.json", "type": "application/json", "size": 130102,
 *                "src": "#config_02b0.json" },
 *       "a1" : { "name": "ct_in_t1.nii.gz", "type": "", "size": 1300514,
 *                "src": "#threebrain-document/a1" }
 *     },
 *     "layers"    : [
 *       { "id": "l1", "asset": "a1", "handlers": [ "VolumeHandler" ],
 *         "targetSubject": "yael_demo_001" }
 *     ],
 *     "state"     : {
 *       "controllers" : { "Opacity - ct_in_t1": 0.5, "Background Color": "#fefefe" },
 *       "camera"      : { "position": { "x": 500, "y": 0, "z": 0 }, "target": { ... },
 *                         "up": { ... }, "zoom": 1 },
 *       "sliceZoom"   : { "coronal": 1, "axial": 1, "sagittal": 2 },
 *       "ruler"       : [ [ -13.6, 1.3, -20.8 ], [ -10.2, 4.1, -18.0 ] ]
 *     },
 *     "electrodes": { "prototypes": {}, "contacts": [], "guide": null },
 *     "extensions": {}
 *   }
 *
 * - `format`, `version`: a reader refuses a document of a higher version.
 * - `assets`: the original bytes of each file, keyed by id; never parsed data.
 *   The bytes are in `src` (the key of a block embedded in the page, see
 *   `EmbeddedData.js`), `data` (inline base64) or `url`, tried in that order.
 *   `type` is the file's MIME type, "" when the browser had none.
 * - `scene.base`: the scene the page started with. `widget` is the startup data
 *   the page got (R's `x`: `data_filename`, `settings`, `force_render`), with
 *   `settings.remote_passkey` cut to its port, so no key leaves the page, and
 *   with the saved page as the place of its files: `settings.cache_folder` is
 *   "#", `settings.worker_script` the worker's block key (or null).
 *   `files` maps each scene file, by its path relative to
 *   `widget.settings.cache_folder`, to its asset: the config JSON
 *   (`data_filename`) and every group file it names.
 * - `scene.subjects`: per subject, from `ViewerCanvas.getTransforms()`, 4x4
 *   matrices as 16 numbers, row by row. threeBrain draws in tkrRAS, NiiVue in
 *   scanner RAS: `tkrRAS_Scanner` takes every coordinate from one to the other.
 * - `scene.targetSubject`: the subject the viewer showed.
 * - `layers`: the dropped files, in the order they were handled. Each is
 *   dropped again, through the same path (`ViewerApp.handleFileData`), with
 *   `targetSubject`, the subject it went to, as the target subject; `handlers`
 *   names what took it (the drop finds its handlers again). A name dropped
 *   twice replaces its objects, so it is one layer. Not kept: saved viewer
 *   states and transitions (`CanvasStateJSONHandler`,
 *   `CanvasTransitionJSONHandler`), whose effect is in `state`.
 * - `state.controllers`: every control panel row that holds a setting
 *   (`ViewerControlCenter.settingControllers()`), as `{ name: c.save() }`. On
 *   apply, the rows whose value differs once the drops are back are set the
 *   way a bookmark sets them (`ControllerBookmarkPlugin`). A dropped file's
 *   rows are named `<row> - <normalizeImageName(name)>`, e.g.
 *   `Opacity - ct_in_t1`, `Clipping Min - ct_in_t1`, `Color - ct_in_t1`.
 * - `state.camera`: `mainCamera.getState()`; `state.sliceZoom`: the zoom of
 *   each slice panel; `state.ruler`: the ruler's points in scene (tkrRAS)
 *   coordinates.
 * - `electrodes`: electrodes that come from no file: contacts localized in the
 *   viewer. `contacts` are rows of the localization table
 *   (`Electrode.getSummary()`): `Subject`, `Electrode`, `Label`, `Coord_x`,
 *   `Coord_y`, `Coord_z` in tkrRAS, and the other columns R keeps for them.
 *   `prototypes` are electrode prototypes by name, in the JSON the viewer reads
 *   for shafts (`group_data["prototype_<name>"]`; R names them
 *   `<DEVICE>_<PREFIX>`). `guide` names the one the localization showed as the
 *   shaft being placed, or is null. A viewer that localizes adds them back as R
 *   does (`localizeAddPrototype`, `localizeAddElectrode`), so the localization
 *   goes on; any other viewer shows the contacts as spheres, as it shows a
 *   dropped electrode table, beside its scene electrodes. Scene electrodes are
 *   in `scene.base`, and dropped tables are layers.
 * - `extensions`: named data of other apps, kept as they are.
 *   `extensions.niivue` holds what NiiVue has and threeBrain cannot show.
 *
 * NiiVue
 * ------
 * The fields are meant to translate to and from NiiVue's document
 * (`NVDocument`, niivue 0.69.0, `packages/niivue/src/nvdocument.ts` and
 * `nvserializer.ts` at https://github.com/niivue/niivue/tree/63f1dbc2) with
 * nothing left over. From NiiVue:
 *
 *   title, previewImageDataURL
 *     -> title, preview
 *   encodedImageBlobs[i] + imageOptionsArray[i] (imageOptionsMap: image id to i)
 *     -> an asset (the NIfTI bytes) + a layer (VolumeHandler), in order i;
 *        opacity, cal_min, cal_max, colormap -> that layer's rows in
 *        state.controllers; other options -> extensions.niivue
 *   meshesString: meshes, their per-vertex layers; meshOptionsArray
 *     -> an asset (written as GIfTI) + a layer (SurfaceHandler); color and
 *        opacity -> its rows; per-vertex values -> value file assets + layers;
 *        the rest -> extensions.niivue
 *   meshesString: fibers
 *     -> a .tck asset + a layer (StreamlineHandler)
 *   connectomes
 *     -> nodes to electrodes.contacts (size as Radius, color kept as a
 *        column); edges -> extensions.niivue
 *   sceneData.azimuth, elevation, volScaleMultiplier -> state.camera
 *   sceneData.crosshairPos -> the crosshair rows in state.controllers
 *   sceneData.pan2Dxyzmm -> zoom to state.sliceZoom; offset -> extensions.niivue
 *   sceneData.gamma, clipPlanes, clipPlaneDepthAziElevs -> extensions.niivue
 *   opts
 *     -> rows with a counterpart (backColor -> Background Color, ...); all of
 *        opts also in extensions.niivue
 *   labels, encodedDrawingBlob, completedMeasurements, completedAngles
 *     -> extensions.niivue; chained measurements also as state.ruler
 *   customData -> extensions.niivue
 *
 * To NiiVue:
 *
 *   scene.base
 *     -> volume files to encodedImageBlobs, surfaces to meshesString, scene
 *        electrodes to a connectome and shaft meshes
 *   assets + layers
 *     -> read by NiiVue's own loaders (NIfTI, MGZ, FreeSurfer, GIfTI, TCK,
 *        TRK); electrode tables to a connectome; value and color map tables
 *        to node colors
 *   state.controllers
 *     -> opts and per-image options where NiiVue has them; the crosshair to
 *        sceneData.crosshairPos
 *   state.camera, state.sliceZoom
 *     -> sceneData azimuth, elevation, volScaleMultiplier, pan2Dxyzmm[3]
 *   state.ruler -> completedMeasurements, completedAngles
 *   electrodes
 *     -> connectome nodes; shafts as meshes (prototype geometry through its
 *        transform)
 *   scene.subjects -> the tkrRAS to scanner RAS step for all of the above
 *   title, preview -> title, previewImageDataURL
 *   the whole document without the asset bytes
 *     -> customData, so a document that went through NiiVue comes back whole
 */

const FORMAT = "threebrain.document";
const VERSION = 1;

// Drops whose effect is all in the state a document keeps anyway: a saved
// viewer state, and a transition, which would play its animation again
const NOT_RECORDED = [ "CanvasStateJSONHandler", "CanvasTransitionJSONHandler" ];

// this bundle, as `threeBrain.VERSIONS` (index.js) gives it
const GENERATOR = {
  name      : "threeBrain",
  version   : typeof __THREEBRAIN_VERSION__ !== "undefined" ? __THREEBRAIN_VERSION__ : null,
  buildTime : typeof __THREEBRAIN_BUILD_TIME__ !== "undefined" ? __THREEBRAIN_BUILD_TIME__ : null,
};

class ViewerDocument {

  constructor() {
    // bumped by `reset()`: a drop still being copied then belongs to a scene
    // that is gone
    this._generation = 0;
    this.reset();
  }

  /** A new scene: nothing dropped yet. */
  reset() {
    this._generation++;
    // { name, blob, handlers, targetSubject }, in the order they were handled
    this.layers = [];
    // sections of an applied document, kept for the next save
    this.electrodes = { prototypes : {}, contacts : [], guide : null };
    this.extensions = {};
  }

  /**
   * Keeps a file someone dropped. The bytes are copied now, as a dropped
   * `File` stops reading once the file on disk changes; the viewer holds
   * them, besides what it made of them, until the scene changes.
   * @param {File} file - the file
   * @param {string} name - its name, which picked its reader
   * @param {string[]} handlers - what took it (`handleFileData`)
   * @param {string} targetSubject - the subject it went to
   */
  async recordDrop( file, name, handlers, targetSubject ) {
    if( handlers.every(( handler ) => NOT_RECORDED.includes( handler )) ) { return; }
    const generation = this._generation;
    const blob = new Blob( [ await file.arrayBuffer() ], { type : file.type } );
    if( generation !== this._generation ) { return; }
    // a name dropped again replaces its objects, and so its layer
    this.layers = this.layers.filter(( layer ) => layer.name !== name );
    this.layers.push({ name, blob, handlers : [ ...handlers ], targetSubject });
  }

  /**
   * Forgets the drops that any of `handlerNames` took, after a clear button
   * removed what those handlers added.
   */
  clearLayers( handlerNames ) {
    this.layers = this.layers.filter(( layer ) => {
      return !layer.handlers.some(( handler ) => handlerNames.includes( handler ));
    });
  }

  /**
   * The document, and the bytes that go with it.
   * @param {ViewerApp} app - the viewer
   * @param {object} options
   * @param {string} options.title
   * @param {object} options.base - the page's scene: `widget`, its startup
   *   data, and `files`, `[{ path, blob }]` with `path` relative to the data
   *   folder
   * @param {string} [options.preview] - a PNG data URL
   * @returns {{ doc: object, blocks: object[] }} `doc` is the document; `blocks` are
   *   `{ key, blob }`, each to embed in the page under `key`
   */
  serialize( app, { title = "", base, preview = "" } = {} ) {
    const canvas = app.canvas;
    const assets = {};
    const blocks = [];

    const files = {};
    base.files.forEach(({ path, blob }, index ) => {
      const id = `s${ index + 1 }`;
      const key = `#${ path }`;
      assets[ id ] = { name : path.split( "/" ).pop(), type : blob.type, size : blob.size, src : key };
      files[ path ] = id;
      blocks.push({ key, blob });
    });

    const layers = this.layers.map(( layer, index ) => {
      const id = `a${ index + 1 }`;
      const key = `#threebrain-document/${ id }`;
      assets[ id ] = { name : layer.name, type : layer.blob.type, size : layer.blob.size, src : key };
      blocks.push({ key, blob : layer.blob });
      return {
        id            : `l${ index + 1 }`,
        asset         : id,
        handlers      : [ ...layer.handlers ],
        targetSubject : layer.targetSubject ?? null,
      };
    });

    const subjects = {};
    const subjectCodes = new Set([
      ...asArray( canvas.shared_data.get( ".subject_codes" ) ), ...canvas.subject_codes,
    ]);
    subjectCodes.forEach(( code ) => {
      let matrices;
      // a subject without subject data has no transforms
      try { matrices = canvas.getTransforms( code ); } catch (e) { return; }
      subjects[ code ] = {
        tkrRAS_Scanner : matrices.tkrRAS_Scanner.clone().transpose().toArray(),
        tkrRAS_MNI305  : matrices.tkrRAS_MNI305.clone().transpose().toArray(),
      };
    });

    const controllers = {};
    app.controlCenter.settingControllers().forEach(( c ) => {
      controllers[ c._name ] = c.save();
    });

    const sliceZoom = {};
    for( let type in canvas.sideCanvasList ) {
      sliceZoom[ type ] = canvas.sideCanvasList[ type ].zoomLevel;
    }

    // Contacts localized in this viewer, as its localization table lists them,
    // with the guide it shows; a viewer that does not localize keeps the
    // section of the document it applied
    let electrodes = JSON.parse( JSON.stringify( this.electrodes ) );
    if( asArray( app.settings.control_presets ).includes( "localization" ) ) {
      const localization = app.controlCenter.localizationData;
      const guide = localization.electrodePrototype;
      const guideParams = guide && guide.isElectrodePrototype ? guide._params.geomParams : null;
      const guideName = guideParams ?
        String( guide._params.prototype_name ?? guideParams.name ?? "guide" ) : null;
      const contacts = localization.electrodes
        .map(( el ) => el.instance?.getSummary())
        .filter(( row ) => row && typeof row === "object" );
      electrodes = JSON.parse( JSON.stringify({
        prototypes : guideParams ? { [ guideName ] : guideParams } : {},
        contacts   : contacts,
        guide      : guideName,
      }));
    }

    const doc = {
      format    : FORMAT,
      version   : VERSION,
      title     : title,
      created   : new Date().toISOString(),
      generator : { ...GENERATOR },
      preview   : preview,
      scene     : {
        targetSubject : canvas.get_state( "target_subject" ) ?? null,
        subjects      : subjects,
        base          : { widget : base.widget, files : files },
      },
      assets    : assets,
      layers    : layers,
      state     : {
        controllers : controllers,
        // a copy: `getState()` hands out vectors it reuses
        camera      : JSON.parse( JSON.stringify( canvas.mainCamera.getState() ) ),
        sliceZoom   : sliceZoom,
        ruler       : canvas.rulerHelper.knots.map(( v ) => [ v.x, v.y, v.z ]),
      },
      electrodes : electrodes,
      extensions : JSON.parse( JSON.stringify( this.extensions ) ),
    };
    return { doc, blocks };
  }

  /**
   * Shows `doc` in the scene the page just loaded from it (`scene.base`): drops
   * its files again in order, adds its electrodes, then sets the panel rows
   * that differ, the camera, the slice zoom and the ruler. The drops are
   * recorded again, so the viewer can be saved again.
   * @param {ViewerApp} app - the viewer, with its control panel built
   * @param {object} doc - a parsed document
   * @param {object} [options]
   * @param {function} [options.isObsolete] - true once newer data replaced
   *   the scene; the rest is then left out
   */
  async applyTo( app, doc, { isObsolete = () => false } = {} ) {
    if( !doc || typeof doc !== "object" || doc.format !== FORMAT ) {
      console.warn( "[ViewerDocument] Not a threeBrain viewer document; nothing applied." );
      return;
    }
    if( !( doc.version <= VERSION ) ) {
      console.warn( `[ViewerDocument] The document is version ${ doc.version }; this viewer ` +
        `reads version ${ VERSION } and older. Nothing applied.` );
      return;
    }
    const canvas = app.canvas;
    const assets = doc.assets ?? {};

    for( let layer of asArray( doc.layers ) ) {
      if( isObsolete() ) { return; }
      const asset = assets[ layer?.asset ];
      if( !asset ) {
        console.warn( `[ViewerDocument] Layer ${ layer?.id } has no asset; left out.` );
        continue;
      }
      try {
        let blob = null;
        if( typeof asset.src === "string" ) {
          blob = decodeEmbeddedBlob( asset.src, { binary : true } );
        }
        if( !blob && typeof asset.data === "string" ) {
          blob = new Blob( [ Uint8Array.from( atob( asset.data ), ( c ) => c.charCodeAt( 0 ) ) ] );
        }
        if( !blob && typeof asset.url === "string" ) {
          const response = await fetch( asset.url );
          if( response.ok ) { blob = await response.blob(); }
        }
        if( !blob ) { throw new Error( "its bytes are missing" ); }

        const file = new File( [ blob ], asset.name, { type : asset.type ?? "" } );
        const data = await canvas.fileLoader.loadFromResponse( file );
        if( isObsolete() ) { return; }

        // The handlers read the target subject while `handleFileData` runs
        // them, which is before its first `await` (where it records the drop);
        // so the subject is put back right after the call.
        const subject = canvas.get_state( "target_subject" );
        let handled;
        try {
          if( typeof layer.targetSubject === "string" ) {
            canvas.set_state( "target_subject", layer.targetSubject );
          }
          handled = app.handleFileData( data, asset.name, { file } );
        } finally {
          canvas.set_state( "target_subject", subject );
        }
        const handlers = await handled;
        if( handlers.length === 0 ) { throw new Error( "nothing in this viewer takes it" ); }
      } catch (e) {
        console.warn( `[ViewerDocument] Cannot add ${ asset.name }: ${ e?.message ?? e }` );
      }
    }
    if( isObsolete() ) { return; }

    // Contacts from no file, before the rows: the localization guide sets rows
    // of its own (its `viewer_options`)
    if( doc.electrodes && typeof doc.electrodes === "object" ) {
      this.electrodes = JSON.parse( JSON.stringify( doc.electrodes ) );
      const contacts = asArray( this.electrodes.contacts )
        .filter(( row ) => row && typeof row === "object" );
      const guide = this.electrodes.prototypes?.[ this.electrodes.guide ];
      try {
        if( asArray( app.settings.control_presets ).includes( "localization" ) ) {
          const controlCenter = app.controlCenter;
          if( guide && typeof guide === "object" ) {
            controlCenter.localizeAddPrototype( JSON.parse( JSON.stringify( guide ) ) );
          }
          contacts.forEach(( row ) => {
            const el = controlCenter.localizeAddElectrode({
              ...row, mode : "CT/volume", fireEvents : false,
            });
            // `localizeAddElectrode` takes the hemisphere from the viewer
            if( el && typeof row.Hemisphere === "string" ) {
              el.update({ Hemisphere : row.Hemisphere });
            }
          });
        } else if( contacts.length ) {
          new ElectrodeCoordinateHandler().handleData( contacts, app, "electrodes",
            { clearFirst : false } );
        }
      } catch (e) {
        console.warn( `[ViewerDocument] Cannot show the document's electrodes: ${ e?.message ?? e }` );
      }
    }

    // The rows the drops left different. A row this viewer lacks goes through:
    // `setFromDictionary` renames old names and skips the rest.
    const state = doc.state ?? {};
    const saved = state.controllers ?? {};
    const controllers = {};
    for( let name in saved ) {
      const c = app.controllerGUI.getController( name );
      if( c.isfake || JSON.stringify( c.save() ) !== JSON.stringify( saved[ name ] ) ) {
        controllers[ name ] = saved[ name ];
      }
    }
    new ControllerBookmarkPlugin({ controllers, camera : state.camera }).bindApp( app );

    const sliceZoom = state.sliceZoom ?? {};
    for( let type in sliceZoom ) {
      const side = canvas.sideCanvasList[ type ];
      if( side && typeof sliceZoom[ type ] === "number" ) { side.zoom( sliceZoom[ type ] ); }
    }

    if( Array.isArray( state.ruler ) ) {
      const ruler = canvas.rulerHelper;
      ruler.clearKnots();
      state.ruler.forEach(( point ) => {
        ruler.addKnot( new Vector3().fromArray( point ), -1, false );
      });
      ruler.updateGeometry();
    }

    if( doc.extensions && typeof doc.extensions === "object" ) {
      this.extensions = JSON.parse( JSON.stringify( doc.extensions ) );
    }
    canvas.needsUpdate = true;
  }

}

export { ViewerDocument };
