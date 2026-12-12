import { Vector3 } from 'three';
import { asArray } from '../utils/asArray.js';
import { base64ToBytes } from '../utils/base64.js';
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
 * "Download Viewer (JSON)" (`exportViewerJSON`) writes the same document as a
 * file of its own: indented, `format` first and `assets` last, each asset's
 * bytes inline as `data` in place of `src`, and `widget.settings.worker_script`
 * null (no worker travels in it).
 *
 * A saved page, or its JSON, dropped on a viewer opens in it:
 * `ViewerDocument.read` takes the document and its bytes out of the file
 * without running anything in it, and `ViewerApp.openDocument` hands the
 * viewer the document's scene as new startup data, which clears what the
 * viewer showed. A page opens at any size, as it is read a window at a time;
 * a JSON file is read as one text, which Chrome holds up to about 512 MB.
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
 * nothing left over. From NiiVue (the plan; nothing reads a NiiVue document
 * yet):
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
 * To NiiVue, as "Download NiiVue Document (NVD)" writes it
 * (`formats/exportNVDocument.js`): what the viewer shows, with every field of
 * NiiVue's document, in scanner RAS (through the target subject's
 * `tkrRAS_Scanner`):
 *
 *   title, preview -> title, previewImageDataURL
 *   the volume files of scene.base, bytes unchanged
 *     -> encodedImageBlobs + imageOptionsArray, in gray: the slice volume
 *        first (NiiVue's background), then the others, at opacity 1 when the
 *        viewer shows them as a volume, else 0
 *   dropped volumes (layers VolumeHandler took)
 *     -> images after those: opacity from `Opacity - X` (0 when
 *        `Visibility - X` is hidden), cal_min and cal_max from
 *        `Clipping Min - X` and `Clipping Max - X`, colormap gray when
 *        `Color Mode - X` is discrete, else warm
 *   surfaces (scene and dropped) and electrode shafts
 *     -> meshesString: pts (each vertex through its object's world matrix),
 *        tris, one rgba255 color, opacity, visible
 *   dropped streamlines
 *     -> meshesString fibers: pts, offsetPt0, fiberColor "Fixed" (one color)
 *   electrode contacts (scene, dropped and localized)
 *     -> one connectome per subject: a node per contact at its center,
 *        sizeValue its radius as drawn (0, which NiiVue leaves out, when its
 *        electrode is hidden), one node color; no edges
 *   state.camera -> sceneData azimuth, elevation, volScaleMultiplier (zoom)
 *   the crosshair
 *     -> sceneData.crosshairPos: a fraction of the background's box, as
 *        NiiVue's mm2frac gives it (the box turned to RAS axes)
 *   state.sliceZoom -> sceneData.pan2Dxyzmm: [ 0, 0, 0, the largest zoom ]
 *   Background Color -> opts.backColor
 *   the slice panels shown -> opts.sliceType multiplanar, with the 3D view
 *     (multiplanarShowRender always); else render. opts.meshThicknessOn2D
 *     0.5: a slice panel shows surfaces near its slice, as the viewer draws
 *     their cross-sections, not whole over the image
 *   state.ruler
 *     -> completedMeasurements (each segment) and completedAngles (each two
 *        segments), on the axial slice through the crosshair
 *   sceneData.gamma, clipPlanes, clipPlaneDepthAziElevs -> NiiVue's defaults
 *   labels, encodedDrawingBlob, meshOptionsArray, imageOptionsMap -> empty
 *   the whole document without the asset bytes -> customData
 *
 * Only the volume files go to NiiVue as files; surfaces, shafts and
 * streamlines go as numbers. Not carried: per-vertex surface colors (curvature,
 * annotations, values), atlas label colors, contact colors and values, the
 * camera's roll and 3D pan, a zoom per slice panel, and streamline filters;
 * `customData` keeps them as the viewer had them, but without the bytes the
 * document cannot be opened again from the NiiVue document alone.
 */

const FORMAT = "threebrain.document";
const VERSION = 1;

// Drops whose effect is all in the state a document keeps anyway: a saved
// viewer state, and a transition, which would play its animation again
const NOT_RECORDED = [ "CanvasStateJSONHandler", "CanvasTransitionJSONHandler" ];

// the bytes of a saved page `ViewerDocument.read` holds at a time
const READ_WINDOW = 8 * 1024 * 1024;

// this bundle, as `threeBrain.VERSIONS` (index.js) gives it
const GENERATOR = {
  name      : "threeBrain",
  version   : typeof __THREEBRAIN_VERSION__ !== "undefined" ? __THREEBRAIN_VERSION__ : null,
  buildTime : typeof __THREEBRAIN_BUILD_TIME__ !== "undefined" ? __THREEBRAIN_BUILD_TIME__ : null,
};

class ViewerDocument {

  constructor() {
    this.reset();
  }

  /** A new scene: nothing dropped yet. */
  reset() {
    // { name, blob, handlers, targetSubject }, in the order they were handled
    this.layers = [];
    // sections of an applied document, kept for the next save
    this.electrodes = { prototypes : {}, contacts : [], guide : null };
    this.extensions = {};
  }

  /**
   * Keeps a file someone dropped: the `File` itself, not a copy of its bytes,
   * until the scene changes. A save reads it then. A `File` from disk stops
   * reading once the file on disk changes or moves, and the save then stops
   * and names it (`collectViewerDocument`).
   * @param {File} file - the file
   * @param {string} name - its name, which picked its reader
   * @param {string[]} handlers - what took it (`handleFileData`)
   * @param {string} targetSubject - the subject it went to
   */
  recordDrop( file, name, handlers, targetSubject ) {
    if( handlers.every(( handler ) => NOT_RECORDED.includes( handler )) ) { return; }
    // a name dropped again replaces its objects, and so its layer
    this.layers = this.layers.filter(( layer ) => layer.name !== name );
    this.layers.push({ name, blob : file, handlers : [ ...handlers ], targetSubject });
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
   * Reads a saved viewer: a page "Download Viewer (HTML)" wrote, or a file
   * "Download Viewer (JSON)" wrote, told apart by the file name. Nothing in the
   * file runs. A page is read a window at a time, never as one text, so it
   * opens whatever its size: its script elements give the document and each
   * file's blocks (`EmbeddedData.js`), and each file is decoded from its blocks
   * a window at a time. A JSON file is read as one text, which Chrome holds up
   * to about 512 MB.
   * @param {File} file - the file
   * @returns {Promise<{ doc: object, blobs: Map<string, Blob> }>} the document,
   *   its assets without `src` and `data`, and the bytes of each asset by id
   *   (an asset whose bytes are not in the file has none)
   * @throws {Error} when the file is no saved viewer, or not one this viewer
   *   opens; the message says why, to the person who dropped it
   */
  static async read( file ) {
    // one character per byte, so positions in the text are byte offsets
    const latin1 = new TextDecoder( "latin1" );
    // a page's blocks by key: { partition, size, start, end }, in bytes
    const blocks = new Map();
    let source;
    if( /\.html?$/i.test( file.name ?? "" ) ) {
      // Where the text of each script element lies. Outside a script: a
      // comment, or a script start tag, which runs to the first ">" outside
      // quoted values; inside one: its end tag.
      const opening = /<(!--|script(?=[\s/>]))/gi;
      const closing = /<\/script(?=[\s/>])/gi;
      const tagRest = /(?:[^>"']|"[^"]*"|'[^']*')*>/y;
      const attributePattern = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      // the character references `outerHTML` writes in attribute values
      const named = new Map([ [ "amp", "&" ], [ "quot", '"' ], [ "apos", "'" ], [ "lt", "<" ],
        [ "gt", ">" ], [ "nbsp", String.fromCharCode( 160 ) ] ]);
      const utf8 = new TextDecoder();
      let documentRange = null;
      // the script element being read: { attributes, start }
      let script = null;
      let comment = false;
      // what is read and not scanned yet, from the file offset `base`
      let bytes = new Uint8Array( 0 );
      let base = 0;
      for( let next = 0; next < file.size; ) {
        const chunk = new Uint8Array( await file.slice( next, next + READ_WINDOW ).arrayBuffer() );
        next += chunk.length;
        if( bytes.length ) {
          const joined = new Uint8Array( bytes.length + chunk.length );
          joined.set( bytes );
          joined.set( chunk, bytes.length );
          bytes = joined;
        } else {
          bytes = chunk;
        }
        const text = latin1.decode( bytes );
        // scanned up to here; the rest waits for the next window
        let at = 0;
        for( ;; ) {
          if( comment ) {
            const end = text.indexOf( "-->", at );
            if( end < 0 ) {
              at = Math.max( at, text.length - 2 );
              break;
            }
            comment = false;
            at = end + 3;
          } else if( script ) {
            closing.lastIndex = at;
            const match = closing.exec( text );
            const tagEnd = match ? text.indexOf( ">", match.index ) : -1;
            if( tagEnd < 0 ) {
              at = Math.max( at, match ? match.index : text.length - 8 );
              break;
            }
            const end = base + match.index;
            if( !documentRange && script.attributes.id === "threebrain-document" ) {
              documentRange = { start : script.start, end : end };
            }
            const key = script.attributes[ "data-for" ];
            if( key !== undefined ) {
              if( !blocks.has( key ) ) { blocks.set( key, [] ); }
              blocks.get( key ).push({
                partition : Number( script.attributes[ "data-partition" ] ),
                // sic, as `EmbeddedData.js` reads it
                size      : Number( script.attributes[ "data-parition-size" ] ),
                start     : script.start,
                end       : end,
              });
            }
            script = null;
            at = tagEnd + 1;
          } else {
            opening.lastIndex = at;
            const match = opening.exec( text );
            if( !match ) {
              at = Math.max( at, text.length - 7 );
              break;
            }
            if( match[ 1 ] === "!--" ) {
              comment = true;
              at = match.index + 4;
              continue;
            }
            tagRest.lastIndex = match.index + 7;
            if( !tagRest.exec( text ) ) {
              if( text.length - match.index > 1048576 ) {
                throw new Error( "it is not a saved viewer (one of its script tags never ends)" );
              }
              at = match.index;
              break;
            }
            const tagEnd = tagRest.lastIndex;
            // attribute names in any case, the first of a name counting; values
            // as UTF-8, with their character references
            const attributes = Object.create( null );
            const tag = utf8.decode( bytes.subarray( match.index + 7, tagEnd - 1 ) );
            for( const [ , name, quoted, single, bare ] of tag.matchAll( attributePattern ) ) {
              const lower = name.toLowerCase();
              if( lower in attributes ) { continue; }
              attributes[ lower ] = ( quoted ?? single ?? bare ?? "" ).replace(
                /&(#[0-9]+|#x[0-9a-f]+|[a-z]+);/gi, ( whole, ref ) => {
                  if( ref[ 0 ] !== "#" ) { return named.get( ref.toLowerCase() ) ?? whole; }
                  const code = /^#x/i.test( ref ) ? parseInt( ref.slice( 2 ), 16 ) : parseInt( ref.slice( 1 ), 10 );
                  return code > 0 && code <= 0x10FFFF ? String.fromCodePoint( code ) : whole;
                });
            }
            script = { attributes, start : base + tagEnd };
            at = tagEnd;
          }
        }
        // `slice`: the few bytes left, without the window they came from
        bytes = bytes.slice( at );
        base += at;
      }
      if( !documentRange ) {
        throw new Error( "it is not a saved viewer (it holds no viewer document)" );
      }
      source = await file.slice( documentRange.start, documentRange.end ).text();
    } else {
      source = await file.text();
      // Chrome gives an empty text for a file longer than its longest string
      if( source === "" && file.size > 0 ) {
        throw new Error( `it is too large to open as JSON (${ Math.round( file.size / 1048576 ) } MB, ` +
          "more than this browser reads as one text): save the viewer as HTML instead" );
      }
    }
    let doc;
    try {
      doc = JSON.parse( source );
    } catch (e) {
      throw new Error( `its viewer document cannot be read (${ e?.message ?? e })` );
    }
    if( !doc || typeof doc !== "object" || doc.format !== FORMAT ) {
      throw new Error( "it is not a saved viewer (it holds no viewer document)" );
    }
    if( !( doc.version <= VERSION ) ) {
      throw new Error( `a newer viewer saved it (document version ${ doc.version }; ` +
        `this viewer opens version ${ VERSION } and older)` );
    }
    const widget = doc.scene?.base?.widget;
    const files = doc.scene?.base?.files;
    if( !widget || typeof widget !== "object" || typeof widget.data_filename !== "string" ||
        !widget.settings || typeof widget.settings !== "object" ||
        !files || typeof files !== "object" ) {
      throw new Error( "its viewer document has no scene" );
    }

    const assets = doc.assets && typeof doc.assets === "object" ? doc.assets : {};
    const blobs = new Map();
    for( let id in assets ) {
      const asset = assets[ id ];
      if( !asset || typeof asset !== "object" ) {
        delete assets[ id ];
        continue;
      }
      let blob = null;
      // the bytes keep the asset's type, which a save writes again
      const type = typeof asset.type === "string" ? asset.type : "";
      try {
        // the dropped page's blocks, never this page's, nor any held in
        // memory; read a window at a time, so the tab holds one window of the
        // file, and the `Blob` the rest
        const parts = typeof asset.src === "string" ? blocks.get( asset.src ) : undefined;
        if( parts ) {
          parts.sort(( a, b ) => a.partition - b.partition );
          const gap = parts.findIndex(( part, index ) => part.partition !== index );
          if( gap >= 0 ) { throw new Error( `its block ${ gap } is missing or repeated` ); }
          const pieces = [];
          let size = 0;
          for( let first = 0; first < parts.length; ) {
            let last = first;
            while( last + 1 < parts.length && parts[ last + 1 ].end - parts[ first ].start <= READ_WINDOW ) {
              last++;
            }
            const from = parts[ first ].start;
            const held = new Uint8Array( await file.slice( from, parts[ last ].end ).arrayBuffer() );
            const decoded = [];
            for( let index = first; index <= last; index++ ) {
              const part = parts[ index ];
              const data = base64ToBytes( latin1.decode( held.subarray( part.start - from, part.end - from ) ) );
              if( Number.isFinite( part.size ) && data.length !== part.size ) {
                throw new Error( `its block ${ index } holds ${ data.length } bytes, not ${ part.size }` );
              }
              size += data.length;
              decoded.push( data );
            }
            pieces.push( new Blob( decoded ) );
            first = last + 1;
          }
          if( typeof asset.size === "number" && size !== asset.size ) {
            throw new Error( `the page holds ${ size } of its ${ asset.size } bytes` );
          }
          blob = new Blob( pieces, { type } );
        }
        if( !blob && typeof asset.data === "string" ) {
          blob = new Blob( [ base64ToBytes( asset.data ) ], { type } );
        }
      } catch (e) {
        throw new Error( `the bytes of ${ asset.name ?? id } cannot be read (${ e?.message ?? e })` );
      }
      delete asset.src;
      delete asset.data;
      if( blob ) { blobs.set( id, blob ); }
    }
    doc.assets = assets;
    if( !blobs.has( files[ widget.data_filename ] ) ) {
      throw new Error( `its scene configuration (${ widget.data_filename }) is missing` );
    }
    return { doc, blobs };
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
          blob = new Blob( [ base64ToBytes( asset.data ) ] );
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
        // them, which is before the call returns (it awaits nothing); so the
        // subject is put back right after the call.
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
