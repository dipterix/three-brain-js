import { Vector3, Matrix4 } from 'three';
// Defined all the constants

const CONSTANTS = {
  DEBUG: false,
};


/* ------------------------------------ Layer setups ------------------------------------
  Defines for each camera which layers are visible.
  Protocols are
    Layers:
      - 0, 2, 3: Especially reserved for main camera
      - 1, Shared by all cameras
      - 4, 5, 6: Reserved for side-cameras
      - 7: reserved for all, system reserved
      - 8: main camera only, system reserved
      - 9 side-cameras 1 only, system reserved
      - 10 side-cameras 2 only, system reserved
      - 11 side-cameras 3 only, system reserved
      - 12 side-cameras 4 only, system reserved
      - 13 all side cameras, system reserved
      - 14~31 invisible

*/

CONSTANTS.LAYER_USER_MAIN_CAMERA_0 = 0;           // User use, main camera only
CONSTANTS.LAYER_USER_ALL_CAMERA_1 = 1;            // User use, all cameras visible
CONSTANTS.LAYER_USER_ALL_SIDE_CAMERAS_4 = 4;      // User use, all side cameras
CONSTANTS.LAYER_SYS_ALL_CAMERAS_7 = 7;            // System reserved, all cameras
CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 = 8;            // System reserved, main cameras only
CONSTANTS.LAYER_SYS_CORONAL_9 = 9;                // System reserved, coronal camera only
CONSTANTS.LAYER_SYS_AXIAL_10 = 10;                // System reserved, axial camera only
CONSTANTS.LAYER_SYS_SAGITTAL_11 = 11;             // System reserved, sagittal camera only
CONSTANTS.LAYER_SYS_VOLUME_PASS_12 = 12;          // System reserved, ray-marched volumes; only `VolumePass` draws it
CONSTANTS.LAYER_SYS_ALL_SIDE_CAMERAS_13 = 13;     // System reserved, all side cameras visible
CONSTANTS.LAYER_SYS_RAYCASTER_CLICKABLE_14 = 14;            // System reserved, raycaster use for all "clickables"
// Nothing is a permanent member: objects join and leave through
// `AbstractThreeBrainObject.updateFocusMode()`, which the canvas triggers right
// before it raycasts. Membership is therefore the whole filter -- what may be
// hit right now, rather than what an object happens to be.
CONSTANTS.LAYER_SYS_RAYCASTER_ALL_15 = 15;        // System reserved, raycaster opt-in

CONSTANTS.LAYER_INVISIBLE_31 = 31;                // invisible layer, but keep rendered


/* ------------------------------------ Camera constants ------------------------------------ */

CONSTANTS.MAIN_CAMERA_MAX_ZOOM = 40;
CONSTANTS.MAIN_CAMERA_MIN_ZOOM = 0.5;
CONSTANTS.MAIN_CAMERA_ZOOM_SPEED = 1.2;
CONSTANTS.SIDE_CAMERA_MAX_ZOOM = 40;
CONSTANTS.SIDE_CAMERA_MIN_ZOOM = 1.0;
CONSTANTS.SIDE_CAMERA_ZOOM_SPEED = 1.5;

/* ------------------------------------ Crosshair constants ------------------------------------ */

// `g`/`G` step the `Crosshair Gap` through these sizes (mm), ascending; 50 is the
// controller's maximum, which hides the crosshair
CONSTANTS.CROSSHAIR_GAP_PRESETS = [ 0, 1, 2, 4, 8, 50 ];

/* ------------------------------------ Volume size limits ------------------------------------
  `NiftiImage` (`formats/NIfTIImage.js`) never returns a volume larger than
  these: a bigger file is read decimated, and its non-zero core re-read at a
  finer stride when that core is small. The voxels in a volume set the size of
  every buffer the volume objects keep, several of them 4 bytes per voxel
  (`DataCube2.voxelColor`, its gradient volume), so 2^27 keeps each at 512 MiB.
  Each volume is also one 3D texture, and WebGPU allows 2048 texels per axis
  unless the device asks for more (`maxTextureDimension3D`; ours does not).
*/
CONSTANTS.MAX_VOLUME_VOXELS = 2 ** 27;        // voxels per frame
CONSTANTS.MAX_VOLUME_CORE_VOXELS = 2 ** 24;   // a non-zero core this small is re-read at a finer stride
CONSTANTS.MAX_VOLUME_AXIS = 2048;             // voxels per axis

/* ------------------------------------ Global constants ------------------------------------
*/

// reorder render depth to force renders to render objects with maximum render order first
CONSTANTS.MAX_RENDER_ORDER = 9999999;
CONSTANTS.VEC_ORIGIN = new Vector3( 0, 0, 0 );
// Anatomcal axis RAS is the normal XYZ, LAI is the other direction
CONSTANTS.VEC_ANAT_R = new Vector3( 1, 0, 0 );
CONSTANTS.VEC_ANAT_A = new Vector3( 0, 1, 0 );
CONSTANTS.VEC_ANAT_S = new Vector3( 0, 0, 1 );
CONSTANTS.VEC_ANAT_L = new Vector3( -1, 0, 0 );
CONSTANTS.VEC_ANAT_P = new Vector3( 0, -1, 0 );
CONSTANTS.VEC_ANAT_I = new Vector3( 0, 0, -1 );

CONSTANTS.MNI305_to_MNI152 = new Matrix4().set(
  0.9975, -0.0073, 0.0176, -0.0429,
  0.0146, 1.0009, -0.0024, 1.5496,
  -0.013, -0.0093, 0.9971, 1.184,
  0, 0, 0, 1
);

CONSTANTS.MNI152_to_MNI305 = CONSTANTS.MNI305_to_MNI152.clone().invert();

// overlay canvas z-index
CONSTANTS.ZINDEX_BASE = 1;

// You can only change which key is pressed. However, you cannot change shift & ctrl or alt
// To do that you must go into the code
CONSTANTS.KEY_DEBUG                   = "KeyD";         // `cmd+opt+shift+D` - Debug
CONSTANTS.KEY_USE_RULER               = "KeyR";         // `r` - Ruler
CONSTANTS.KEY_RAYCASTER_ALL           = "KeyF";         // `f` - Hold key F to raycaster on all objects and highlight the first intersection
CONSTANTS.KEY_CYCLE_FOCUS_TYPE        = "KeyF";         // `⇧F` - cycle through the focus-mode object types
CONSTANTS.KEY_HIDDEN_FEATURES         = "KeyH";         // `cmd+opt+shift+H` - Hidden gems
CONSTANTS.KEY_SIDE_PANEL              = "KeyP";         // `p` - toggle side panel
CONSTANTS.KEY_ZOOM                    = "KeyZ";         // `z/⇧Z` - zoom out/in
CONSTANTS.KEY_CYCLE_SLICE_MODE        = "KeyM";         // `m` - cycle through slice mode
CONSTANTS.KEY_CYCLE_CROSSHAIR_GAP     = "KeyG";         // `g/G` - next/previous crosshair gap
CONSTANTS.KEY_CYCLE_VIEW_LAYOUT       = "KeyL";         // `l` - cycle through view layouts
CONSTANTS.KEY_CYCLE_LEFT              = "BracketLeft";  // `[` - cycle through left hemisphere material
CONSTANTS.KEY_CYCLE_RIGHT             = "BracketRight"; // `]` - cycle through right hemisphere material
CONSTANTS.KEY_CYCLE_LEFT_OPACITY      = "BracketLeft";  // `⇧[` - cycle through left hemisphere opacity
CONSTANTS.KEY_CYCLE_RIGHT_OPACITY     = "BracketRight"; // `⇧]` - cycle through right hemisphere opacity
CONSTANTS.KEY_CYCLE_SURFACE_COLOR     = "KeyK";         // `k` - cycling surface color type
CONSTANTS.KEY_CYCLE_ELECTRODES_NEXT   = "Period";       // `.`/`⇧>` - next contact; ⇧ also centers the crosshair on it
CONSTANTS.KEY_CYCLE_ELECTRODES_PREV   = "Comma";        // `,`/`⇧<` - previous contact; ⇧ also centers the crosshair on it
CONSTANTS.KEY_CYCLE_ELEC_VISIBILITY   = "KeyV";         // `v` - toggle electrode visibility
CONSTANTS.KEY_TOGGLE_ELEC_LABEL_VISIBILITY   = "KeyV";  // `⇧V` - toggle electrode label visibility
CONSTANTS.KEY_CYCLE_ELEC_OUTLINE      = "KeyO";         // `o` - cycle through outline options
// CONSTANTS.KEY_CYCLE_ELEC_TRANSLUCENT  = "KeyT";         // `t` - cycle through translucent options
CONSTANTS.KEY_CYCLE_ELEC_SHAPE        = "KeyO";         // `⇧O` - cycle through electrode shapes
CONSTANTS.KEY_CYCLE_SURFACE           = "KeyP";         // `⇧P` - cycle through surfaces types
CONSTANTS.KEY_CYCLE_MATERIAL          = "KeyM";         // `⇧M` - change surface material types (lighting model)
CONSTANTS.KEY_CYCLE_VOXEL_TYPE        = "KeyA";         // `a` - change voxel (volume) to be displayed
CONSTANTS.KEY_CYCLE_ATLAS_MODE        = "KeyL";         // `⇧L` - cycle through voxel display mode
CONSTANTS.KEY_OVERLAY_CORONAL         = "KeyC";         // `⇧C` - toggle coronal plane in main scene
CONSTANTS.KEY_OVERLAY_AXIAL           = "KeyA";         // `⇧A` - toggle axial plane in main scene
CONSTANTS.KEY_OVERLAY_SAGITTAL        = "KeyS";         // `⇧S` - toggle sagittal plane in main scene
CONSTANTS.KEY_MOVE_CORONAL            = "KeyE";         // `q/⇧Q` - move coronal forward/backward
CONSTANTS.KEY_MOVE_AXIAL              = "KeyQ";         // `w/⇧W` - move axial forward/backward
CONSTANTS.KEY_MOVE_SAGITTAL           = "KeyW";         // `e/⇧E` - move sagittal forward/backward
CONSTANTS.KEY_CYCLE_CLIPPING_PLANE    = "KeyC";         // `c` - Change clipping plane
CONSTANTS.KEY_CYCLE_ANIMATION         = "KeyD";         // `d/⇧D` - cycle through animation clips or values
CONSTANTS.KEY_SYNC_THRESHOLD          = "KeyT";         // `t` - synchronize threshold with animation clip name & keep the threshold
CONSTANTS.KEY_TOGGLE_ANIMATION        = "KeyS";         // `s` - play/pause timer
CONSTANTS.KEY_ADJUST_ELECTRODE_LOCATION_R = "Digit1";     // `1/⇧1` - adjust electrode locations along Right/Left axis
CONSTANTS.KEY_ADJUST_ELECTRODE_LOCATION_A = "Digit2";     // `2/⇧2` - adjust electrode locations along Anterior/Posterior axis
CONSTANTS.KEY_ADJUST_ELECTRODE_LOCATION_S = "Digit3";     // `3/⇧3` - adjust electrode locations along Superior/Inferior axis
CONSTANTS.KEY_ADJUST_ELECTRODE_QUATERNION = "Digit4";     // `4/⇧4` - rotate electrode shaft
CONSTANTS.KEY_REGISTER_FROM_CROSSHAIR = "Backquote";    // `` ` `` - Register electrode from crosshair
// same key; the canvas state `backtickIntent` decides which of the two it means
CONSTANTS.KEY_SNAP_NEAREST_CLICKABLE  = "Backquote";    // `` ` `` - Focus the clickable object nearest the crosshair


CONSTANTS.TOOLTIPS = {};
CONSTANTS.TOOLTIPS.KEY_SIDE_PANEL              = "p";
CONSTANTS.TOOLTIPS.KEY_ZOOM                    = "z/Z";
CONSTANTS.TOOLTIPS.KEY_CYCLE_SLICE_MODE        = "m";
CONSTANTS.TOOLTIPS.KEY_CYCLE_CROSSHAIR_GAP     = "g/G";
CONSTANTS.TOOLTIPS.KEY_CYCLE_VIEW_LAYOUT       = "l";
CONSTANTS.TOOLTIPS.KEY_CYCLE_LEFT              = "[";
CONSTANTS.TOOLTIPS.KEY_CYCLE_RIGHT             = "]";
CONSTANTS.TOOLTIPS.KEY_CYCLE_LEFT_OPACITY      = "⇧[";
CONSTANTS.TOOLTIPS.KEY_CYCLE_RIGHT_OPACITY     = "⇧]";
CONSTANTS.TOOLTIPS.KEY_CYCLE_ELECTRODES_NEXT   = "./⇧>";
CONSTANTS.TOOLTIPS.KEY_CYCLE_ELECTRODES_PREV   = ",/⇧<";
CONSTANTS.TOOLTIPS.KEY_CYCLE_ELEC_VISIBILITY   = "v";
CONSTANTS.TOOLTIPS.KEY_TOGGLE_ELEC_LABEL_VISIBILITY   = "⇧V";
CONSTANTS.TOOLTIPS.KEY_CYCLE_ELEC_OUTLINE      = "o";
// CONSTANTS.TOOLTIPS.KEY_CYCLE_ELEC_TRANSLUCENT  = "t";
CONSTANTS.TOOLTIPS.KEY_CYCLE_ELEC_SHAPE        = "⇧O";
CONSTANTS.TOOLTIPS.KEY_CYCLE_SURFACE           = "⇧P";
CONSTANTS.TOOLTIPS.KEY_CYCLE_SURFACE_COLOR     = "k";
CONSTANTS.TOOLTIPS.KEY_CYCLE_MATERIAL          = "⇧M";
CONSTANTS.TOOLTIPS.KEY_OVERLAY_CORONAL         = "⇧C";
CONSTANTS.TOOLTIPS.KEY_OVERLAY_AXIAL           = "⇧A";
CONSTANTS.TOOLTIPS.KEY_OVERLAY_SAGITTAL        = "⇧S";
CONSTANTS.TOOLTIPS.KEY_MOVE_CORONAL            = "e/E";
CONSTANTS.TOOLTIPS.KEY_MOVE_AXIAL              = "q/Q";
CONSTANTS.TOOLTIPS.KEY_MOVE_SAGITTAL           = "w/W";
CONSTANTS.TOOLTIPS.KEY_CYCLE_CLIPPING_PLANE    = "c";
CONSTANTS.TOOLTIPS.KEY_CYCLE_ANIMATION         = "d/D";
CONSTANTS.TOOLTIPS.KEY_SYNC_THRESHOLD          = "t";
CONSTANTS.TOOLTIPS.KEY_TOGGLE_ANIMATION        = "s";
CONSTANTS.TOOLTIPS.KEY_CYCLE_VOXEL_TYPE        = "a";
CONSTANTS.TOOLTIPS.KEY_CYCLE_ATLAS_MODE        = "⇧L";
CONSTANTS.TOOLTIPS.KEY_CYCLE_FOCUS_TYPE        = "f/⇧F";
CONSTANTS.TOOLTIPS.KEY_REGISTER_FROM_CROSSHAIR     = "`";
CONSTANTS.TOOLTIPS.KEY_ADJUST_ELECTRODE_LOCATION_R = "1/⇧1";
CONSTANTS.TOOLTIPS.KEY_ADJUST_ELECTRODE_LOCATION_A = "2/⇧2";
CONSTANTS.TOOLTIPS.KEY_ADJUST_ELECTRODE_LOCATION_S = "3/⇧3";
CONSTANTS.TOOLTIPS.KEY_ADJUST_ELECTRODE_QUATERNION = "4/⇧4";
CONSTANTS.TOOLTIPS.KEY_USE_RULER                   = "r/⇧R";
CONSTANTS.TOOLTIPS.KEY_SNAP_NEAREST_CLICKABLE      = "`/⇧`";

// Regular expressions
CONSTANTS.REGEXP_SURFACE_GROUP    = /^Surface - (.+) \((.+)\)$/;  // Surface - pial (YAB)
CONSTANTS.REGEXP_VOLUME_GROUP     = /^Volume - (.+) \((.+)\)$/;   // Volume - brain.finalsurfs (YAB)
CONSTANTS.REGEXP_ELECTRODE_GROUP  = /^Electrodes \((.+)\)$/;                  // Electrodes (YAB)
CONSTANTS.REGEXP_SURFACE          = /^([\w ]+) (Left|right) Hemisphere - (.+) \((.+)\)$/;   // Standard 141 Left Hemisphere - pial (YAB)
CONSTANTS.REGEXP_ATLAS            = /^Atlas - ([^\(\)]+)\s\(/;  // Atlas - aparc_aseg (YAB)
CONSTANTS.REGEXP_VOLUME           = /^(.+) \((.+)\)$/;                   // brain.finalsurfs (YAB)
CONSTANTS.REGEXP_ELECTRODE        = /^(.+), ([0-9]+) - (.*)$/;     // YAB, 1 - pSYLV12

// Lights
CONSTANTS.LIGHTS = {
  'AMBIENT' : {                       // Color for ambient light that lights up all cameras
    'COLOR' : 0xffffff,
    'INTENSITY' : 0.3,
  },
  'DIRECTIONAL': {                    // main camera casting towards objects
    'COLOR' : 0xffffff,
    'INTENSITY' : 1.5,
  },
};

// freemesh
CONSTANTS.DEFAULT_COLOR = 0;
CONSTANTS.VERTEX_COLOR = 1;
CONSTANTS.VOXEL_COLOR = 2;
CONSTANTS.ELECTRODE_COLOR = 3;

// dat.GUI folders
CONSTANTS.FOLDERS = {
  'background-color'      : 'Default',
  'sync-viewers'          : 'Default',
  'video-recorder'        : 'Export Settings',
  'reset-main-camera'     : 'Default',
  'copy-viewer-state'     : 'Export Settings',
  'bookmark'              : 'Export Settings',
  'export-viewer'         : 'Export Settings',
  'main-camera-position'  : 'Default',
  'toggle-helpper'        : 'Default',
  'focus-object'          : 'Default',
  'remote-control'        : 'Default',
  'toggle-side-panels'    : 'Volume Settings',
  'reset-side-panels'     : 'Volume Settings',
  'side-three-planes'     : 'Volume Settings',
  'side-electrode-dist'   : 'Volume Settings',
  'atlas'                 : 'Volume Settings',
  'subject-selector'      : 'Electrode Settings',
  'surface-selector'      : 'Surface Settings',
  'hemisphere-material'   : 'Surface Settings',
  'tractography'          : 'Tractography Settings',
  'electrode-style'       : 'Electrode Settings',
  'electrode-mapping'     : 'Electrode Settings',
  'dragdrop'              : 'Custom Geometry Settings',
  'animation'             : 'Data Visualization',
  'highlight-selection'   : 'Data Visualization',
  'localization'          : 'Electrode Localization',
  'acpc-realign'          : 'ACPC Realign',
  'hidden-features'       : 'Hidden Gems',
};

CONSTANTS.THRESHOLD_OPERATORS = [
  'v = T1',
  '|v| < T1',
  '|v| >= T1',
  'v < T1',
  'v >= T1',
  'v in [T1, T2]',
  'v not in [T1,T2]'
];

// FreeSurfer surface types
CONSTANTS.FREESURFER_SURFACE_TYPES = [
  "pial", "pial_lgi", "pial.T1",
  "white", "smoothwm", "smoothwm.nofix", "white.preaparc",
  "sphere.reg", "sphere", "qsphere.nofix",
  "inflated", "inflated.nofix",
  "orig", "orig.nofix", "orig.premesh"
];

/**
 * .renderOrder : Number
This value allows the default rendering order of scene graph objects to be overridden although opaque and transparent objects remain sorted independently. When this property is set for an instance of Group, all descendants objects will be sorted and rendered together. Sorting is from lowest to highest renderOrder. Default value is 0.
 */
CONSTANTS.RENDER_ORDER = {
  'DataCube2' : -1,
  'DataCube2ISOSurface' : 501,
  'DataCube'  : CONSTANTS.MAX_RENDER_ORDER - 1,
  "Electrode" : -500,
  "InstancedElectrode": -501,
  "RulerHelper" : 502,
};


CONSTANTS.SINGLETONS = {
  "line-segments" : "line_segments_singleton"
};

CONSTANTS.RENDER_CANVAS = {
  "main" : "main",
  "side" : "side"
};

CONSTANTS.GEOMETRY = {
  "crosshair-gap-half" : 0,
  "electrode-outline-threhsold" : 0.7,
  "streamline-retention-count": 200,
  "streamline-linewidth-factor": 0.5,
  // `Line Simplify Factor`: how far (mm) a drawn streamline may stray from its
  // points, and the controller's upper limit; 0 draws every point
  "streamline-simplify-tolerance": 0.05,
  "streamline-simplify-tolerance-max": 0.2,
  // On-screen radius of the focus-mode marker at `mainCamera.zoom === 1`; the
  // marker divides by the live zoom each frame to stay this size.
  "focus-marker-size": 3.0,
  // Backtick snap to the clickable object nearest the crosshair: it reaches
  // this far (mm) past the side views' frustum, and never past the maximum
  "crosshair-snap-margin": 500,
  "crosshair-snap-max-distance": 1000,
  // `Radius Ratio`: the smallest radius (mm) it draws a contact at, by the
  // contact's own radius, as [ own radius at least, smallest radius ] pairs,
  // largest first; a contact smaller than all of them gets
  // `electrode-radius-min`. Its log scale needs positive radii, which also keep
  // the contact matrices invertible for picking
  "electrode-radius-min-by-size": [ [ 0.5, 0.1 ], [ 0.05, 0.01 ] ],
  "electrode-radius-min": 1e-4,
};


/**
 * Instructs whether canvas should be rendered continuously
 *
 * this.canvas.render() only resets the last bit, so `RenderOnce` means exactly
 * one frame and anything above it keeps the canvas rendering across frames.
 * Playback (pause) resets the first bit.
 *
 * `TrackballChange` is no longer raised by anything: the trackball asks for one
 * frame at a time through `RenderOnce`, so a frame is painted only when the
 * camera actually moved on it. The bit is kept because it is still the thing
 * `ViewerCanvas._onTrackballEnded()` and `ViewerApp.updateIdleWatchdog()` clear
 * defensively, and because `render()` masks against it.
 */
CONSTANTS.CANVAS_RENDER_STATE = {
  "Animate" : 0b100,
  "TrackballChange" : 0b010,
  "RenderOnce" : 0b001,  // also true or 1
  "NoRender" : 0b000,
  "Mask" : 0b111
};



// ------- EVENTS -------------------------------------

CONSTANTS.EVENTS = {};
CONSTANTS.EVENTS.onThreeBrainObjectDisposeStart = "threeBrainObject.disposeStart";
CONSTANTS.EVENTS.onThreeBrainObjectDisposeGPUStart = "threeBrainObject.disposeGPUStart";
CONSTANTS.EVENTS.onDataCube2ColorUpdated = "datacube2.useColorLookupTable";


export { CONSTANTS };

