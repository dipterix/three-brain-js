import {
  Vector2, Vector3, Color, Scene, Object3D, Matrix3, Matrix4,
  // OrthographicCamera,
  DirectionalLight, AmbientLight,
  Raycaster, ArrowHelper, BoxHelper, AlwaysDepth,
  LoadingManager, FileLoader,
  AnimationClip, AnimationMixer,
  Mesh,
  SphereGeometry, BufferGeometry, MeshBasicMaterial,
  LineBasicMaterial, LineSegments
} from 'three';
import { Inspector } from 'three/addons/inspector/Inspector.js';
import { json2csv } from 'json-2-csv';
import download from 'downloadjs';

// Core
import { ThrottledEventDispatcher } from './ThrottledEventDispatcher.js';
import { HauntedArcballControls } from './HauntedArcballControls.js';
import { HauntedOrthographicCamera } from './HauntedOrthographicCamera.js';
import { AnimationParameters } from './AnimationParameters.js';
import { CanvasContext2D } from './context.js';
import { CanvasFileLoader2 } from './DataLoaders.js';
import { SideCanvas } from './SideCanvas.js';
import { StorageCache } from './StorageCache.js';
import { CanvasEvent } from './events.js';
import { CONSTANTS } from './constants.js';
import { createMainRendererInterface, createSideRendererInterface } from './createRenderer.js';
import { VolumePass } from './VolumePass.js';
import { Compass, BasicCompass } from '../geometry/compass.js';
import { GeometryFactory } from './GeometryFactory.js';
import { NamedLut } from './NamedLut.js';
import { RulerHelper } from '../geometry/RulerHelper.js';
import { SpriteMarker } from '../geometry/SpriteMarker.js';

// Utility
import { asArray } from '../utils/asArray.js';
import { asColor, invertColor, colorLuma } from '../utils/color.js';
import { extractLink } from '../utils/extractLink.js';
import { get_or_default, as_Matrix4, set_visibility, set_display_mode } from '../utils.js';

import { getThreeBrainInstance } from '../geometry/abstract.js';
import { installAcceleratedRaycast } from '../Math/meshBVH.js';

// Route `Mesh.raycast` through the BVH-aware implementation. Meshes without a
// bounds tree keep the stock three.js behaviour, so this is inert until a
// geometry opts in.
installAcceleratedRaycast();

const FOCUS_MODE_INFO_KEYS = [ "name", "type", "position", "index", "display", "threshold" ];

// `getInfoText` bakes an aligned label into each line for the panel; R wants the
// value on its own.
const INFO_LABEL_REGEX = /^[A-Za-z][A-Za-z0-9 .]*:\s*/;
function stripInfoLabel( text ) {
  if( typeof text !== "string" ) { return text; }
  return text.replace( INFO_LABEL_REGEX, "" );
}

const CanvasState = CONSTANTS.CANVAS_RENDER_STATE;

const _mainCameraUpdatedEvent = {
  type  : "viewerApp.mainCamera.updated",
  muffled: true
};

const _stateDataChangeEvent = {
  type      : "viewerApp.state.updated",
  immediate : false
};

const _subjectStateChangedEvent = {
  type : "viewerApp.subject.changed"
};

const _colorMapChanged = {
  type : "viewerApp.electrodes.colorMapChanged",
  immediate: true
};

const _newObjectFocusedEvent = {
  type : "viewerApp.canvas.newObjectFocused",
  immediate: false
};

const _clearScene = {
  type : "viewerApp.canvas.clearScene",
  immediate: true
}

const _setBackground = {
  type : "viewerApp.canvas.setBackground",
  immediate: true
}

const CONSTANT_GEOM_PARAMS = CONSTANTS.GEOMETRY;

const BLACK_COLOR = new Color().set(0, 0, 0);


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

class ViewerCanvas extends ThrottledEventDispatcher {

  // private

  // public

  constructor(
    viewerApp, width, height, side_width = 250, shiny_mode = false

  ) {
    // old arguments
    // el, width, height, side_width = 250, shiny_mode=false,
    // debug = false, has_webgl2 = true, fileLoader = undefined

    // old call
    // this.canvas = new ViewerCanvas(
    //   viewerApp.$wrapper,
    //   width ?? this.$wrapper.clientWidth,
    //   height ?? this.$wrapper.clientHeight,
    //   250, false, this.debug, webgl2Enabled,
    //   this.fileLoader );

    // new call
    // this.canvas = new ViewerCanvas( this, width, height, 250, false );
    super( viewerApp.$wrapper );

    // Store reference to parent app for invokeWorker access
    this._app = viewerApp;

    const el = viewerApp.$wrapper,
          debug = viewerApp.debug,
          fileLoader = viewerApp.fileLoader;

    width = width ?? el.clientWidth;
    height = height ?? el.clientHeight;


    this._tmpVec3 = new Vector3();
    this._tmpVec3A = new Vector3();
    this._tmpMat4 = new Matrix4();

    this.isViewerCanvas = true;
    this.debug = debug;
    this.debugVerbose('Debug Mode: ON.');

    // DOM container information
    this.$el = el;
    this.container_id = this.$el.getAttribute( 'data-target' );
    this._time_info = {
      selected_object : {
        position: new Vector3()
      }
    };
    this.globalClock = viewerApp.globalClock;
    this.timeChanged = true;
    // Debug switch: run the renderers on their WebGL2 backend even when WebGPU
    // is available
    this.forceWebGL = viewerApp.forceWebGL === true;
    // Whether the side views may borrow the main renderer, and with it its GPU
    // device, instead of each keeping one of their own
    this.shareRenderer = viewerApp.shareRenderer !== false;

    // Side panel initial size in pt
    this.side_width = side_width;
    this._sideCanvasCSSWidth = side_width;

    // Indicator of whether we are in R-shiny environment, might change the name in the future if python, matlab are supported
    this.shiny_mode = shiny_mode;

    // Element container
    this.main_canvas = document.createElement('div');
    this.main_canvas.className = 'THREEBRAIN-MAIN-CANVAS';
    this.main_canvas.style.width = width + 'px';
    this.$mainCanvas = this.main_canvas;

    // Container that stores mesh objects from inputs (user defined) for each inquery
    this.mesh = new Map();
    this.threebrain_instances = new Map();

    // Stores all electrodes
    this.subject_codes = [];
    this.electrodes = new Map();
    this.electrodePrototypes = new Map();
    this.slices = new Map();
    this.ct_scan = new Map();
    this.atlases = new Map();
    this.tracts = new Map();
    this.singletons = new Map();
    this._show_ct = false;
    this.surfaces = new Map();
    this.textDecorators = new Map();
    this.state_data = new Map();

    // action event listener functions and dispose flags
    this._disposed = false;

    // for global usage
    this.shared_data = new Map();

    // Stores all groups
    this.group = new Map();

    // All mesh/geoms in this store will be calculated when raycasting
    this.clickable = new Map();
    this.clickableArray = [];

    // Dispatcher of handlers when mouse is clicked on the main canvas
    this._mouse_click_callbacks = {};

    // update functions

    /* A render flag that tells renderers whether the canvas needs update.
          Case -1, -2, ... ( < 0 ) : stop rendering
          Case 0: render once
          Case 1, 2: render until reset
    lower _renderFlag will be ignored if higher one is set. For example, if
    _renderFlag=2 and pause_animation only has input of 1, renderer will ignore
    the pause signal.
    */
    this._renderFlag = CanvasState.NoRender;
    this.needsUpdate = undefined;
    /* Whether the side views have to be drawn again. Raised by every
      `needsUpdate`, but not by the trackball, which only moves the main camera:
      rotating the main view leaves the side views as they were, so they are
      not redrawn for it (see `render()`). */
    this._sideViewsNeedUpdate = true;

    // Disable raycasting, soft deprecated
    this.disable_raycast = true;

    // If legend is drawn, should be continuous or discrete.
    this.color_type = 'continuous';

    // If there exists animations, this will control the flow;
    this.animation_clips = new Map();
    this.colorMaps = new Map();
    this.animParameters = new AnimationParameters( this._app.timer );

    // Set pixel ratio, separate settings for main and side renderers
    this.pixel_ratio = [ window.devicePixelRatio, window.devicePixelRatio ];
    // Generate a canvas domElement using 2d context to put all elements together
    // Since it's 2d canvas, we might also add customized information onto it
    this.domElement = document.createElement('canvas');
    this.domElement.style.position = "absolute";
    this.domContextWrapper = new CanvasContext2D( this.domElement, this.pixel_ratio[0] );
    this.domContext = this.domContextWrapper.context;
    this.background_color = '#ffffff'; // white background
    this._backgroundObject = new Color();
    this.foreground_color = '#000000';
    this.domContext.fillStyle = this.background_color;


    // General scene.
    // Use solution from https://stackoverflow.com/questions/13309289/three-js-geometry-on-top-of-another to set render order
    this.scene = new Scene();
    this.origin = new Object3D();
    this.origin.position.copy( CONSTANTS.VEC_ORIGIN );
    this.scene.add( this.origin );

    // Add crosshair for side-canvas
    // generate crosshair
    // Each line runs this far (mm) from the crosshair, so it crosses the whole
    // side view: a panel wider than tall sees +-128 mm times its width over
    // height around the volume's center at zoom 1
    const crosshairHalfLength = 1024;
  	this.crosshairGroup = new Object3D();
  	const crosshairGeometryLR = new BufferGeometry()
  	  .setFromPoints([
  	    new Vector3( -crosshairHalfLength, 0, 0 ), new Vector3( - CONSTANTS.GEOMETRY["crosshair-gap-half"], 0, 0 ),
  	    new Vector3( CONSTANTS.GEOMETRY["crosshair-gap-half"], 0, 0 ), new Vector3( crosshairHalfLength, 0, 0 )
  	  ]);
  	const crosshairMaterialLR = new LineBasicMaterial({
      color: 0x00ff00, transparent: true, depthTest : false
    });
    const crosshairLR = new LineSegments( crosshairGeometryLR, crosshairMaterialLR );
    crosshairLR.renderOrder = CONSTANTS.RENDER_ORDER.DataCube;
    crosshairLR.layers.set( CONSTANTS.LAYER_SYS_CORONAL_9 );
    crosshairLR.layers.enable( CONSTANTS.LAYER_SYS_AXIAL_10 );
    this.crosshairGroup.add( crosshairLR );
    this.crosshairGroup.LR = crosshairLR;

    const crosshairGeometryPA = new BufferGeometry()
  	  .setFromPoints([
  	    new Vector3( 0, -crosshairHalfLength, 0 ), new Vector3( 0, - CONSTANTS.GEOMETRY["crosshair-gap-half"], 0 ),
  	    new Vector3( 0, CONSTANTS.GEOMETRY["crosshair-gap-half"], 0 ), new Vector3( 0, crosshairHalfLength, 0 )
  	  ]);
  	const crosshairMaterialPA = new LineBasicMaterial({
      color: 0x00ff00, transparent: true, depthTest : false
    });
    const crosshairPA = new LineSegments( crosshairGeometryPA, crosshairMaterialPA );
    crosshairPA.renderOrder = CONSTANTS.RENDER_ORDER.DataCube;
    crosshairPA.layers.set( CONSTANTS.LAYER_SYS_AXIAL_10 );
    crosshairPA.layers.enable( CONSTANTS.LAYER_SYS_SAGITTAL_11 );
    this.crosshairGroup.add( crosshairPA );
    this.crosshairGroup.PA = crosshairPA;

    const crosshairGeometryIS = new BufferGeometry()
  	  .setFromPoints([
  	    new Vector3( 0, 0, -crosshairHalfLength ), new Vector3( 0, 0, - CONSTANTS.GEOMETRY["crosshair-gap-half"] ),
  	    new Vector3( 0, 0, CONSTANTS.GEOMETRY["crosshair-gap-half"] ), new Vector3( 0, 0, crosshairHalfLength )
  	  ]);
  	const crosshairMaterialIS = new LineBasicMaterial({
      color: 0x00ff00, transparent: true, depthTest : false
    });
    const crosshairIS = new LineSegments( crosshairGeometryIS, crosshairMaterialIS );
    crosshairIS.renderOrder = CONSTANTS.RENDER_ORDER.DataCube;
    crosshairIS.layers.set( CONSTANTS.LAYER_SYS_CORONAL_9 );
    crosshairIS.layers.enable( CONSTANTS.LAYER_SYS_SAGITTAL_11 );
    this.crosshairGroup.add( crosshairIS );
    this.crosshairGroup.IS = crosshairIS;

    this.scene.add( this.crosshairGroup );

    // Add crosshair text
    this.crosshairCompass = new BasicCompass ({
      arrowLength : 2,
      textDistance : 6,
      textSize: 4,
      layer : CONSTANTS.LAYER_SYS_ALL_SIDE_CAMERAS_13
    });
    this.scene.add( this.crosshairCompass.container );

    // For electrodes with guided directions
    this.crossArrowHelper = new ArrowHelper(
      new Vector3( 0, 0, 1 ), new Vector3( 0, 0, 0 ), 5, 0x00ffff, 2 );
    this.crossArrowHelper.children[0].material.depthFunc = AlwaysDepth;
    this.crossArrowHelper.children[1].material.depthFunc = AlwaysDepth;
    this.crossArrowHelper.visible = false;
    this.scene.add( this.crossArrowHelper );
    this._crosshairPosition = new Vector3();
    this._previousCrosshairPosition = new Vector3();

    // For rulers
    this.rulerHelper = new RulerHelper( 0xff0000 );
    this.rulerHelper.layers.set( CONSTANTS.LAYER_SYS_ALL_CAMERAS_7 );
    this.rulerHelper.visible = false;
    this.scene.add( this.rulerHelper );

    /* Main camera
        Main camera is initialized at 500,0,0. The distance is stayed at 500 away from
        origin (stay at right &look at left)
        The view range is set from -150 to 150 (left - right) respect container ratio
        render Frustum plane is from 1 to 10000, sufficient for brain object.
        Parameters:
          position: 500,0,0
          left: -150, right: 150, near 1, far: 10000
          layers: 0, 1, 2, 3, 7, 8
          center/lookat: origin (0,0,0)
          up: 0,1,0 ( heads up )
    */
    this.mainCamera = new HauntedOrthographicCamera( this, width, height );
    this._mainCameraPositionNormalized = new Vector3();

    // Add main camera to scene
    this.add_to_scene( this.mainCamera, true );

    // Add ambient light to make scene soft
    const ambientLight = new AmbientLight(
      CONSTANTS.LIGHTS.AMBIENT.COLOR,
      CONSTANTS.LIGHTS.AMBIENT.INTENSITY
    );
    ambientLight.layers.set( CONSTANTS.LAYER_SYS_ALL_CAMERAS_7 );
    ambientLight.name = 'main light - ambient';
    this.add_to_scene( ambientLight, true ); // soft white light


    // The main view's render interface, which owns the renderer the side views
    // draw with. It is not usable until `rendererReady` (see below).
    this.mainRendererInterface = createMainRendererInterface({
      canvas: document.createElement('canvas'),
      forceWebGL: this.forceWebGL
    });
    this.main_renderer = this.mainRendererInterface.renderer;
    // The canvas the main view draws into. Never read `renderer.domElement` for
    // it: that follows whichever canvas target the renderer is pointed at.
    this.$mainGLCanvas = this.mainRendererInterface.canvas;
    this.mainRendererInterface.setPixelRatio( this.pixel_ratio[0] );
    this.mainRendererInterface.setSize( width, height );
  	// transparent background if the bg is white
  	this.mainRendererInterface.setClearColor( this.background_color, 0.0 );

    // Ray-marched volumes (`DataCube2`) are drawn into a target of their own
    // before the main view's pass; created before any volume, which needs its
    // textures (see `VolumePass`)
    this.volumePass = new VolumePass({ rendererInterface : this.mainRendererInterface });

    this.main_canvas.appendChild( this.domElement );
    this.main_canvas.appendChild( this.$mainGLCanvas );

    const wrapper_canvas = document.createElement('div');
    this.wrapper_canvas = wrapper_canvas;
    this.main_canvas.style.display = 'inline-flex';
    // TODO: check me if block is ok in shiny. Used to be flex with no position style
    this.wrapper_canvas.style.display = 'block';
    this.wrapper_canvas.style.position = 'relative';
    this.wrapper_canvas.style.flexWrap = 'wrap';
    this.wrapper_canvas.style.width = '100%';
    this.wrapper_canvas.style.height = '100%';
    this.sideCanvasEnabled = false;
    this.sideCanvasList = {};
    // the layout last placed by `applyViewLayout()`
    this.viewLayout = undefined;

    // Generate inner canvas DOM element
    // coronal (FB), axial (IS), sagittal (LR)
    // 3 planes are draggable, resizable with open-close toggles 250x250px initial
    this.sideCanvasList.coronal = new SideCanvas( this, "coronal" );
    this.sideCanvasList.axial = new SideCanvas( this, "axial" );
    this.sideCanvasList.sagittal = new SideCanvas( this, "sagittal" );

    // Renderers initialize asynchronously and throw if asked to render before
    // that, so rendering waits for `rendererReady`. The side views are wired up
    // only once the main renderer has initialized, because which backend it
    // ended up on decides whether they can borrow it.
    this.rendererReady = false;
    this._watchDeviceLoss( this.main_renderer );
    this.rendererInitialized = this.mainRendererInterface.init()
      .then(() => {
        this.isWebGPU = this.main_renderer.backend.isWebGPUBackend === true;
        return Promise.all(
          [ "coronal", "axial", "sagittal" ].map( ( name ) => {
            const sideCanvas = this.sideCanvasList[ name ];
            const rendererInterface = createSideRendererInterface({
              canvas                : sideCanvas.$canvas,
              mainRendererInterface : this.mainRendererInterface,
              forceWebGL            : this.forceWebGL,
              shareRenderer         : this.shareRenderer,
            });
            if( rendererInterface.ownsRenderer ) {
              this._watchDeviceLoss( rendererInterface.renderer );
            }
            sideCanvas.useRendererInterface( rendererInterface );
            return rendererInterface.init();
          })
        );
      })
      .then(() => {
        this.rendererReady = true;
        const shared = this.mainRendererInterface.renderer ===
          this.sideCanvasList.coronal.rendererInterface.renderer;
        this.debugVerbose( `Renderer backend: ${ this.isWebGPU ? "WebGPU" : "WebGL2" }, ` +
          `${ shared ? "one renderer for all four canvases" : "a renderer per canvas" }` );
        this.needsUpdate = true;
      }, ( e ) => {
        console.error( "[threeBrain] Unable to initialize the renderer.", e );
      });

    // Add video
    this.video_canvas = document.createElement('video');
    this.video_canvas.setAttribute( "autoplay", "false" );
    // this.video_canvas.setAttribute( "crossorigin", "use-credentials" );
    this.video_canvas.muted = true;

    // this.video_canvas.innerHTML = `<source src="" type="video/mp4">`
    this.video_canvas.height = height / 4;
    this.video_canvas._enabled = false;
    this.video_canvas._time_start = Infinity;
    this.video_canvas._duration = 0;
    this.video_canvas._mode = "hidden";


    // Add main canvas to wrapper element
    this.wrapper_canvas.appendChild( this.main_canvas );
    this.$el.appendChild( this.wrapper_canvas );

    // Controls
    this.trackball = new HauntedArcballControls( this );

    // Follower that fixed at bottom-left
    this.compass = new Compass( this.mainCamera, this.trackball );
    // Hide the anchor first
    this.add_to_scene( this.compass.container, true );
    this.add_to_scene( this.compass.rulerContainer, true );


    // Mouse helpers
    this.mousePositionOnScreen = new Vector2();
    this.mouseRaycaster = new Raycaster();
    // Every consumer of this raycaster takes `items[0]` and discards the rest,
    // so there is nothing to gain from collecting hits behind the nearest one.
    // Meshes carrying a bounds tree read this and take the `raycastFirst` path,
    // which stops descending as soon as the closest hit is proven.
    this.mouseRaycaster.firstHitOnly = true;
    this._mouseEvent = undefined;

    this.highlightBox = new BoxHelper();
    this.highlightBox.material.color.setRGB( 1, 0, 0 );
    this.highlightBox.userData.added = false;
    this.highlightTarget = new Mesh(new SphereGeometry( 1 ), new MeshBasicMaterial());
    this.highlightTarget.layers.disableAll();
    this.highlightTarget.visible = false;
    this.add_to_scene( this.highlightTarget, true );

    // Focus mode (hold F). Kept entirely apart from `object_chosen` and the
    // highlight box above: those drive electrode cycling, the legend value and
    // the R broadcast, none of which should start seeing a surface.
    this.focusModeTarget = null;
    this.hasFocusModeTarget = false;
    this.focusModeMarker = new SpriteMarker( this.mainCamera );
    this.add_to_scene( this.focusModeMarker.object, true );

    this.bounding_box = new BoxHelper();
    this.bounding_box.material.color.setRGB( 0, 0, 1 );
    this.bounding_box.userData.added = false;
    this.bounding_box.layers.set( CONSTANTS.LAYER_INVISIBLE_31 );


    this.setFontSize();

		// File loader
    this.fileLoader = fileLoader ?? new CanvasFileLoader2({
      logger: this.debugVerbose
    });

    this.activated = false;
    this.$el.addEventListener( 'viewerApp.mouse.enterViewer', this._activateViewer );
    this.$el.addEventListener( 'viewerApp.mouse.leaveViewer', this._deactivateViewer );
    this.$el.addEventListener( 'viewerApp.mouse.mousedown', this._onMouseDown, { capture : true } );
    this.$el.addEventListener( 'viewerApp.captureOnce', this._onCaptureOnce );

    this.trackball.addEventListener( "start", this._onTrackballStarted );
    this.trackball.addEventListener( "change", this._onTrackballChanged );
    this.trackball.addEventListener( "end", this._onTrackballEnded );

    // this listener has been moved to controlCenter. Ideally all listeners go there
    // and this canvas is just in charge of passively rendering & updating things
    // this.$mainCanvas.addEventListener( 'mousemove', this._onMouseMove );
  }

  /**
   * These three bracket a camera motion, not a mouse gesture: the trackball
   * damps, so it keeps moving the camera for a dozen or so frames after the
   * pointer is released, and it holds `start`..`end` open for exactly that
   * span. Rendering must follow the camera rather than the pointer, otherwise
   * the picture freezes at release while the camera drifts on, and the next
   * unrelated repaint jumps.
   *
   * Neither of the first two may test `activated`: pointer capture keeps a
   * drag alive outside the viewer, where `viewerApp.mouse.leaveViewer` has
   * already cleared that flag, and the camera moving is on its own reason
   * enough to paint.
   *
   * What they raise is `RenderOnce`, never a persistent bit: `render()` clears
   * it every frame, so a frame is painted only when the camera actually moved
   * on it. Holding the pointer still - anywhere - stops the rendering on the
   * next frame, and a `pointerup` that never arrives cannot pin the canvas open.
   */
  _onTrackballStarted = ( event ) => {
    this._trackballStarted = true;
    this.setRenderFlag( CanvasState.RenderOnce, "|", "Trackball started" );
  }

  _onTrackballChanged = ( event ) => {
    // ignores the bare `change` from `trackball.reset()`, which arrives outside
    // a motion and is covered by `needsUpdate` at its call sites
    if( !this._trackballStarted ) { return; }
    this.setRenderFlag( CanvasState.RenderOnce, "|", "Trackball changed" );
  }

  _onTrackballEnded = () => {
    this._trackballStarted = false;
    // nothing raises `TrackballChange` any more; cleared defensively, the same
    // way `ViewerApp.updateIdleWatchdog()` does
    this.setRenderFlag( CanvasState.TrackballChange ^ CanvasState.Mask, "&", "Trackball ended" );
    // fires once the camera has come to rest, so what is broadcast is the
    // settled position rather than the one at pointer release
    this.dispatch( _mainCameraUpdatedEvent );
  }

  _activateViewer = () => {
    this.activated = true;
    this.needsUpdate = true;
  }

  /**
   * A page that wants pictures of the viewer (e.g. an agent asking for a
   * screenshot) dispatches one `viewerApp.captureOnce` event on the viewer's
   * wrapper (`viewerApp.$wrapper`, `.threejs-brain-canvas`), with an object as
   * `detail`. The viewer draws only when something changes, and a copy of a
   * WebGPU canvas taken outside the frame that drew it can be blank
   * (Chromium) or out of date. So every view that draws in the next frame (the
   * main view, and each shown side view) keeps the object as `_lastRendered`,
   * and a frame is requested. Right after drawing, each view adds
   * `{ canvas, dataURI }` (a PNG data URL) to `detail.views`; the main view
   * also sets `detail.dataURI`. An object left without `dataURI` (e.g. the
   * viewer is hidden) tells the page to copy the canvases itself.
   */
  _onCaptureOnce = ( event ) => {
    const request = event.detail;
    if( !request || typeof request !== "object" ) { return; }
    this._lastRendered = request;
    if( this.sideCanvasEnabled ) {
      Object.values( this.sideCanvasList ).forEach( ( side ) => {
        if( side._enabled ) { side._lastRendered = request; }
      });
    }
    this.needsUpdate = true;
  }
  _deactivateViewer = () => { this.activated = false; }
  /* Moved to viewer control center
  _onMouseMove = ( event ) => {
    if( this.activated ) {
      this._mouseEvent = event;
    }
  }
  */
  _onMouseDown = async ( event ) => {

    // Focus mode takes precedence and never touches `object_chosen`: it answers
    // "what is under the cursor", not "what did the user select".
    if( this.get_state( "focus_mode_activated" ) ) {
      const target = this.focusModePick();
      this.setFocusModeTarget( target );

      // right-click still drives the slices, matching a normal right-click
      if( target && event.detail && event.detail.button == 2 ) {
        this.setSliceCrosshair( target.point );
      }

      this.needsUpdate = true;
      return;
    }

    // The ruler picks exactly what focus mode picks; the only difference is
    // that `setRuler( 'enable' )` also put electrodes on the layer.
    if( this.get_state( "ruler_activated" ) ) {
      const target = this.focusModePick();
      if( target ) {
        let knotPosition = target.point;
        // snap to the nearest contact, as a normal click would
        if( target.instance.isElectrode ) {
          knotPosition = this.focusObject( target.object, { intersectPoint: target.point } );
        }
        this.rulerHelper.addKnot( knotPosition );
        this.needsUpdate = true;
      }
      return;
    }

    // async, but raycaster is always up to date
    const item = this.raycastObjects();
    if( !item || !item.object || !item.object.isMesh ) { return; }

    // normal left-click; a right-click also moves the crosshair
    this.focusObjectAndCrosshair( item.object, {
      intersectPoint : item.point,
      setCrosshair   : event.detail.button == 2,
    });

    this.needsUpdate = true;
  }

  setRenderFlag( flag, operator, message ) {
    const oldFlag = this._renderFlag;
    // TODO: check the flags
    if ( operator === "|" ) {
      this._renderFlag = this._renderFlag | flag;
    } else if ( operator === "&" ) {
      this._renderFlag = this._renderFlag & flag;
    } else {
      this._renderFlag = flag;
    }
    if( this.debug && typeof message === "string" && oldFlag !== this._renderFlag ) {
      this.debugVerbose(`${message}  sets rendering flag from ${oldFlag} to ${this._renderFlag} with flag ${flag} and operator ${operator}`);
    }
  }

  setRuler( state ) {

    switch ( state ) {

      case 'enable' :
        this.set_state( "ruler_activated", true );
        // layer 15 has no permanent members, so the ruler has to ask objects to
        // opt in the same way focus mode does
        this.prepareFocusMode({ mode : "ruler" });
        break;

      case 'reset':
        // reset ruler
        this.rulerHelper.clearKnots();
        this.needsUpdate = true;
        break;

      case 'undo':
        this.rulerHelper.removeKnot();
        this.needsUpdate = true;
        break;

      default:

        // do not activate ruler
        this.set_state( "ruler_activated", false );

    }
  }

  /**
   * Give each pick target a chance to attach an acceleration structure before
   * the ray is cast.
   *
   * Dense surfaces keep a bounds tree per morph state and only know which one
   * applies at pick time, so the swap has to happen here rather than at render
   * time. Objects without the hook are left alone and use the stock raycast.
   */
  _prepareRaycastTargets( objects ) {
    for( let ii = 0; ii < objects.length; ii++ ) {
      const inst = getThreeBrainInstance( objects[ ii ] );
      if( inst && typeof inst.prepareForRaycast === "function" ) {
        inst.prepareForRaycast();
      }
    }
  }

  /**
   * Record (or clear) the focus-mode target and move the marker to it.
   *
   * @param {Object|undefined} target as returned by `focusModePick`
   */
  setFocusModeTarget( target ) {
    if( !target || !target.point ) {
      this.focusModeTarget = null;
      this.hasFocusModeTarget = false;
      return;
    }

    this.focusModeTarget = target;
    this.hasFocusModeTarget = true;
    // whether the marker is *shown* is decided once per frame in `update()`,
    // where it can also follow the `Highlight Box` controller
    this.focusModeMarker.setPosition( target.point );

    this.dispatch({
      type : "viewerApp.canvas.objectFocused",
      data : this.focusModeDescription(),
      immediate : true,
    });
  }

  /**
   * Drop the focus target. Called on dispose, on subject switch, and by
   * `AbstractThreeBrainObject.dispose` -- the target holds strong references to
   * an instance and its `Object3D`, so a stale one would pin a whole subject's
   * geometry in memory.
   *
   * @param {Object} [instance] clear only if the target points at this instance
   */
  clearFocusModeTarget( instance ) {
    if( !this.focusModeTarget ) { return; }
    if( instance && this.focusModeTarget.instance !== instance ) { return; }
    this.setFocusModeTarget( undefined );
  }

  /**
   * The focus target as a flat record: identifiers and values only, no
   * instances, `Object3D`s or `_params` blobs. Indices are 1-based here, at the
   * reporting boundary, so the panel and R agree while `focusModeTarget` stays
   * in three.js terms.
   */
  focusModeDescription() {
    const target = this.focusModeTarget;
    if( !target || !target.instance ) { return; }

    const inst = target.instance;
    const data = {
      name       : inst.name,
      geom_type  : inst._params ? inst._params.type : undefined,
      subject    : inst.subject_code,
      tkr_ras    : target.point.toArray(),
    };

    const type = typeof inst.getInfoText === "function" ? inst.getInfoText( "type", target ) : undefined;
    if( type ) { data.type = stripInfoLabel( type ); }

    const scanRAS = this.focusModeScannerPosition();
    if( scanRAS ) { data.scan_ras = scanRAS.toArray(); }

    // Only surfaces have indices worth sending. An isosurface hit also carries
    // face/vertex numbers, but they index a marching-cubes mesh that is
    // regenerated on every threshold change, so they would not mean anything on
    // the R side.
    if( inst.isFreeMesh ) {
      if( typeof target.vertexIndex === "number" ) { data.vertex_index = target.vertexIndex + 1; }
      if( typeof target.faceIndex === "number" ) { data.face_index = target.faceIndex + 1; }
    }

    if( inst.isStreamline && typeof inst.tractFromSegment === "function" ) {
      const tract = inst.tractFromSegment( target.segmentIndex );
      if( tract ) {
        data.line_index = tract.tractID + 1;
        if( typeof tract.length === "number" ) { data.line_length = tract.length; }
      }
    }

    if( typeof inst.getInfoText === "function" ) {
      const display = inst.getInfoText( "display", target );
      if( display ) { data.display = stripInfoLabel( display ); }
      const threshold = inst.getInfoText( "threshold", target );
      if( threshold ) { data.threshold = stripInfoLabel( threshold ); }
      if( typeof inst.formatPrimaryVertexValue === "function" ) {
        const underlay = inst.formatPrimaryVertexValue( target.vertexIndex );
        if( underlay ) { data.underlay = underlay; }
      }
    }

    return data;
  }

  /**
   * Scanner-RAS of the focus point. World space is tkrRAS, and `tkrRAS_Scanner`
   * (Norig * inv(Torig)) is precomputed per subject when the subject group loads.
   */
  focusModeScannerPosition() {
    const target = this.focusModeTarget;
    if( !target || !target.instance ) { return; }

    const subjectData = this.shared_data.get( target.instance.subject_code );
    if( !subjectData || !subjectData.matrices ) { return; }

    return this._tmpVec3.copy( target.point )
      .applyMatrix4( subjectData.matrices.tkrRAS_Scanner );
  }

  /**
   * Ask every instance to re-decide whether it may be raycast, then raycast.
   *
   * Membership of `LAYER_SYS_RAYCASTER_ALL_15` is the whole filter, and it is
   * recomputed from scratch on every prepare, so an object that should not be
   * hittable simply is not on the layer. That is deliberately the objects'
   * decision: things like "am I the active volume" are invisible from here.
   *
   * @param {Object} [options]
   * @param {string} [options.mode] - `"ruler"` or `"focus"`
   * @param {string} [options.objectType] - the `Focus Object Type` value
   */
  prepareFocusMode({ mode = "focus", objectType } = {}) {
    if( objectType === undefined ) {
      objectType = this.get_state( "focusModeObjectType", "all" );
    }
    this.dispatch({
      type : "viewerApp.canvas.prepareFocusMode",
      data : { mode : mode, objectType : objectType },
      immediate : true,
      muffled : true,
    });
  }

  /**
   * What is under the cursor, restricted to the focus-mode object type.
   *
   * The one picker for both focus mode (`F`) and the ruler (`R`), so the two
   * cannot drift apart. What separates them is layer membership alone, settled
   * by `prepareFocusMode({ mode })` when the key went down: the ruler also
   * admits electrodes (see `Electrode.updateFocusMode`).
   *
   * Separate from `raycastObjects` because the two answer different questions:
   * that one asks "what did the user click", constrained to the clickable
   * layer; this one asks "what is under the cursor of this kind".
   *
   * @returns {Object|undefined} `{ instance, object, point, distance,
   *   faceIndex, vertexIndex, segmentIndex }`, all indices in three.js
   *   (0-based) terms.
   */
  focusModePick() {
    const raycaster = this.updateRaycast();
    if( !raycaster ) { return; }

    const objectType = this.get_state( "focusModeObjectType", "all" );

    raycaster.layers.set( CONSTANTS.LAYER_SYS_RAYCASTER_ALL_15 );
    // recursion reaches the slice planes and other sub-objects without listing
    // them; anything not on the layer is skipped
    const items = raycaster.intersectObject( this.scene, true );

    let best;
    for( let ii = 0; ii < items.length; ii++ ) {
      const item = items[ ii ];
      const inst = getThreeBrainInstance( item.object );
      if( !inst ) { continue; }

      // hidden streamlines still own live segments inside `instanceCount`;
      // this is per-segment, below object granularity, so it cannot be a
      // layer decision
      if( inst.isStreamline ) {
        if( typeof inst.segmentIsVisible === "function" &&
            !inst.segmentIsVisible( item.faceIndex ) ) { continue; }
      }

      best = this._describeFocusModeHit( inst, item );
      break;
    }

    // The volume is never on the layer -- a hit on the box it is drawn on would
    // not be a voxel. Only one volume is ever active, so ask that one directly.
    if( objectType === "all" || objectType === "3D voxel" ) {
      const volume = this.get_state( "activeDataCube2Instance" );
      if( volume && volume.isDataCube2 && typeof volume.intersectRay === "function" ) {
        const hit = volume.intersectRay( raycaster.ray );
        if( hit && ( !best || hit.distance < best.distance ) ) {
          best = hit;
        }
      }
    }

    return best;
  }

  /**
   * Turn a raw intersection into the record focus mode stores, resolving the
   * per-type index the info panel reports.
   */
  _describeFocusModeHit( inst, item ) {
    const hit = {
      instance : inst,
      object   : item.object,
      point    : item.point.clone(),
      distance : item.distance,
    };

    if( inst.isStreamline ) {
      // `Line2` reports the instance (segment) index here, not a triangle
      hit.segmentIndex = item.faceIndex;
      return hit;
    }

    if( typeof item.faceIndex === "number" ) {
      hit.faceIndex = item.faceIndex;
    }

    // nearest vertex of the hit triangle is the largest barycentric weight
    const face = item.face, barycoord = item.barycoord;
    if( face && barycoord ) {
      let vertexIndex = face.a, weight = barycoord.x;
      if( barycoord.y > weight ) { vertexIndex = face.b; weight = barycoord.y; }
      if( barycoord.z > weight ) { vertexIndex = face.c; }
      hit.vertexIndex = vertexIndex;
    } else if ( face ) {
      hit.vertexIndex = face.a;
    }

    return hit;
  }

  raycastObjects() {
    const raycaster = this.updateRaycast();
    if( !raycaster ) { return; }

    // where clickable objects stay; the ruler uses `focusModePick` instead
    raycaster.layers.set( CONSTANTS.LAYER_SYS_RAYCASTER_CLICKABLE_14 );
    // Only raycast with visible
    const clickableObjects = this.clickableArray.filter((e) => { return( e.visible ) });
    this._prepareRaycastTargets( clickableObjects );
    const items = raycaster.intersectObjects( clickableObjects );

    if( !items || items.length === 0 ) {
      return;
    }

    return items[0];
  }

  /*---- Add objects --------------------------------------------*/
  add_to_scene( m, global = false ){
    if( global ){
      this.scene.add( m );
    }else{
      this.origin.add( m );
    }
  }

  // Generic method to add objects
  add_object(g, onProgress) {
    this.debugVerbose('Generating geometry '+g.type);

    if( onProgress ) {
      onProgress(`Generating ${g.type}`);
    }

    let gen_f = GeometryFactory[ g.type ],
        inst = gen_f(g, this);

    if( !inst || typeof(inst) !== 'object' || !inst.object ){
      return;
    }

    // make sure subject array exists
    this.init_subject( inst.subject_code );

    if( onProgress ) {
      onProgress(`Finalizing ${g.type}`);
    }

    inst.finish_init();
    return( inst );
  }

  // Make object clickable (mainly electrodes)
  makeClickable( name, obj ){
    if( !obj ) { return; }
    if( this.clickable.has( name ) ){
      // remove from this.clickableArray
      const sub = this.clickable.get( name ),
            idx = this.clickableArray.indexOf( sub );
      if( idx > -1 ){
        this.clickableArray.splice(idx, 1);
      }
    }
    this.clickable.set( name, obj );
    this.clickableArray.push( obj );
  }

  removeClickable( name ) {
    if( this.clickable.has( name ) ){
      // remove from this.clickableArray
      const sub = this.clickable.get( name ),
            idx = this.clickableArray.indexOf( sub );
      if( idx > -1 ){
        this.clickableArray.splice(idx, 1);
      }
      this.clickable.delete( name );
    }
  }

  // Add geom groups. This function can be async if the group contains
  // cached data. However, if there is no external data needed, then this
  // function is synchronous
  _addBasicGroup( g ) {
    let gp = new Object3D();
    gp.name = 'group_' + g.name;
    asArray(g.layer).forEach( (ii) => { gp.layers.enable( ii ) } );
    gp.position.fromArray( g.position );
    if(g.trans_mat !== null){
      let trans = new Matrix4();
      trans.set(...g.trans_mat);
      let inverse_trans = new Matrix4().copy( trans ).invert();

      gp.userData.trans_mat = trans;
      gp.userData.inv_trans_mat = inverse_trans;

      if(!g.disable_trans_mat){
        gp.applyMatrix4(trans);
      }
    }

    gp.userData.construct_params = g;

    if(!g.group_data || typeof g.group_data !== "object") {
      g.group_data = {};
    }
    gp.userData.group_data = g.group_data;
    this.group.set( g.name, gp );
    this.add_to_scene(gp);

    // special case, if group name is "__global_data",
    // or starts with "_internal_group_data_", then set group variable
    const isGlobalGroup = g.name === '__global_data' && g.group_data;
    const isSubjectGroup = g.name.startsWith("_internal_group_data_") && g.group_data;
    if( isGlobalGroup ) {
      for( let _n in g.group_data ){
        this.shared_data.set(_n.substring(15), g.group_data[ _n ]);
      }
      // check if ".subject_codes" is in the name
      const subject_codes = asArray( this.shared_data.get(".subject_codes") );
      if( subject_codes.length > 0 ){

        // generate transform matrices
        subject_codes.forEach((scode) => {

          let subject_data = this.shared_data.get(scode);
          if( subject_data && typeof(subject_data) === "object" ){
            const Norig = as_Matrix4( subject_data.Norig );
            const Torig = as_Matrix4( subject_data.Torig );
            const xfm = as_Matrix4( subject_data.xfm );
            const tkrRAS_MNI305 = as_Matrix4( subject_data.vox2vox_MNI305 );
            const MNI305_tkrRAS = new Matrix4()
              .copy(tkrRAS_MNI305).invert();
            const tkrRAS_Scanner = new Matrix4()
              .copy(Norig)
              .multiply(
                new Matrix4()
                  .copy(Torig)
                  .invert()
              );
            subject_data.matrices = {
              Norig : Norig,
              Torig : Torig,
              xfm : xfm,
              tkrRAS_MNI305 : tkrRAS_MNI305,
              MNI305_tkrRAS : MNI305_tkrRAS,
              tkrRAS_Scanner: tkrRAS_Scanner
            };
            subject_data.surfaceSummary = {};
          }

        });

      }
    } else if ( isSubjectGroup ) {
      // check subject code
      let scode = g.name.substr("_internal_group_data_".length);
      if ( typeof( g.group_data.subject_code ) === "string" ) {
        scode = g.group_data.subject_code;
      }
      let subject_data = g.group_data.subject_data;
      if( subject_data && typeof(subject_data) === "object" ){
        const Norig = as_Matrix4( subject_data.Norig );
        const Torig = as_Matrix4( subject_data.Torig );
        const xfm = as_Matrix4( subject_data.xfm );
        const tkrRAS_MNI305 = as_Matrix4( subject_data.vox2vox_MNI305 );
        const MNI305_tkrRAS = new Matrix4()
          .copy(tkrRAS_MNI305).invert();
        const tkrRAS_Scanner = new Matrix4()
          .copy(Norig)
          .multiply(
            new Matrix4()
              .copy(Torig)
              .invert()
          );
        subject_data.matrices = {
          Norig : Norig,
          Torig : Torig,
          xfm : xfm,
          tkrRAS_MNI305 : tkrRAS_MNI305,
          MNI305_tkrRAS : MNI305_tkrRAS,
          tkrRAS_Scanner: tkrRAS_Scanner
        };
        subject_data.surfaceSummary = {};
        this.shared_data.set(scode, subject_data);
      }
    }

    return gp;
  }

  async add_group (g, cache_folder = 'threebrain_data', onProgress = null) {
    const gp = this._addBasicGroup( g );

    // Async loading group cached data

    const cached_items = asArray( g.cached_items );

    const promises = [];
    cached_items.forEach((nm) => {
      const cache_info = g.group_data[nm];
      if(
        !cache_info || typeof(cache_info) !== "object" ||
        typeof cache_info.file_name !== "string"
      ) { return; }
      const path = (cache_folder + g.cache_name + '/' + cache_info.file_name).replaceAll(/[\\\/]+/g, "/");
      this.debugVerbose(`Loading group [${ g.name }] data: [${ path }]`);


      const onProgressInternal = ( progress ) => {
        let msg = '';
        let fname = path;
        try {
          fname = path.split("/");
          fname = fname[ fname.length - 1 ];

          if( progress.lengthComputable && progress.total > 0 ) {
            const perc = Math.floor(progress.loaded / progress.total * 100);
            msg = `${fname} (${ perc }&percnt;)`;
          } else {
            const size = Math.floor( progress.loaded / 1024 / 1024 );
            msg = `${fname} (${ size }MB)`;
          }
        } catch (e) {
          msg = `${fname} ${msg}`
        }
        try {
          if( typeof onProgress === "function" ) {
            onProgress(msg);
          } else {
            console.debug(msg);
          }

        } catch (e) {}
      };
      const onLoad = ( v ) => {
        if( v && typeof(v) === "object" ) {
          for(let key in v) {
            if( key !== "_originalData_") {
              g.group_data[key] = v[key];
            }
          }
          if ("_originalData_" in v) {
            if( !(nm in g.group_data) ) {
              g.group_data[ nm ] = v[ "_originalData_" ];
            } else {
              const item = g.group_data[ nm ];
              if( typeof item === "object" && item !== null && item.is_cache ) {
                g.group_data[ nm ] = v[ "_originalData_" ];
              }
            }
          }
        }
      };
      const onError = ( e ) => {
        console.warn(e);
      }

      if( this.fileLoader.cacheEnabled ) {
        const p = new Promise( (resolve, reject) => {
          this.fileLoader.load(
            path,
            v => {
              resolve( onLoad(v) );
            },
            onProgressInternal,
            reject
          );
        });
        promises.push( p );
      } else {
        const p = this.fileLoader
          .loadAsync( path, onProgressInternal )
          .then( onLoad )
          .catch( onError );
        promises.push( p );
      }

    });

    if(promises.length) {
      try {
        await Promise.all( promises );
      } catch (e) {
        console.warn(e.message);
      }
    }

    // special case, if group name is "__global_data", then set group variable
    if( g.name === '__global_data' && g.group_data ){
      // this has to be done again to make sure cached data are set properly
      for( let _n in g.group_data ){
        this.shared_data.set(_n.substring(15), g.group_data[ _n ]);
      }

      /*
      const media_content = this.shared_data.get(".media_content");
      if( media_content ){
        for(let video_name in media_content){
          const content = media_content[video_name];
          if( !content.is_url ){
            content.url = (cache_folder + g.cache_name + '/' + content.url).replaceAll(/[\\\/]+/g, "/");
            content.is_url = true;
            const blob = await fetch(content.url).then(r => r.blob());
            content.url = URL.createObjectURL(blob);
          }
        }
      }
      */

    }

    // return loadGroups();
  }

  /**
   * A lost GPU device (a driver reset or crash, the GPU being switched) stops a
   * renderer for good: three's own handler logs the loss and turns it off. Tell
   * the user as well. three ignores losses caused by `dispose()` on WebGPU;
   * `showDeviceLostMessage()` ignores them on WebGL. Called once per renderer,
   * so a borrowed one is wrapped only by the interface that owns it.
   */
  _watchDeviceLoss( renderer ) {
    const threeHandler = renderer.onDeviceLost.bind( renderer );
    renderer.onDeviceLost = ( info ) => {
      threeHandler( info );
      this.showDeviceLostMessage( info );
    };
  }

  // Every canvas the viewer draws into: the main view first, then the three
  // side views. On WebGPU the side views borrow the main view's renderer, so
  // `rendererInterface.ownsRenderer` tells the two arrangements apart.
  rendererInterfaces() {
    const interfaces = [ this.mainRendererInterface ];
    for( const name of [ "coronal", "axial", "sagittal" ] ) {
      const sideCanvas = this.sideCanvasList[ name ];
      if( sideCanvas && sideCanvas.rendererInterface ) {
        interfaces.push( sideCanvas.rendererInterface );
      }
    }
    return interfaces;
  }

  // Debug performance panel: three's Inspector (CPU and GPU time per frame,
  // draw calls, memory, a console), attached to the main renderer only.
  // Frames need no marking here: once attached, three runs its own loop that
  // opens and closes an inspector frame every animation frame, and renders
  // made outside it (like the viewer's) join the latest frame.
  addNerdStats(){
    if( this.__nerdStatsEnabled ) { return; }
    this.inspector = new Inspector();
    // Mount the panel on the page rather than where three would put it, next to
    // the renderer's canvas in `$mainCanvas`. The camera controls capture every
    // pointer pressed inside `$mainCanvas`, so the panel's buttons never got a
    // click, and hovering the panel counted as hovering the viewer, so typing
    // in it fired keyboard shortcuts. Its toggle and panel are `position: fixed`.
    this.$wrapper.appendChild( this.inspector.domElement );
    // three r186: the setter calls `inspector.setRenderer()`, which sets the
    // inspector up, after the renderer's own `init()` if that is still to come.
    // r185 needed an `inspector.init()` here; r186's Inspector has none.
    this.main_renderer.inspector = this.inspector;
    this.__nerdStatsEnabled = true;
  }

  /**
   * Covers the main view with a message asking to reload, once the renderers'
   * GPU device is lost (see the constructor). Shown once, for all renderers.
   * @param {Object} info - three's device-loss info (`api`, `message`, `reason`)
   */
  showDeviceLostMessage( info ) {
    // disposing the WebGL fallback loses its context on purpose
    if( this._disposed || this.$deviceLostMessage ) { return; }

    const $message = document.createElement( 'div' );
    $message.className = 'threejs-brain-device-lost';
    // positioned like the 2D overlay canvas, over the main view
    $message.style.width = `${ this.main_canvas.clientWidth }px`;
    $message.style.height = `${ this.main_canvas.clientHeight }px`;

    const $text = document.createElement( 'p' );
    $text.innerText = "The 3D viewer lost its graphics device and stopped drawing. " +
      "Reload the page to restore it.";
    $message.appendChild( $text );

    const $reload = document.createElement( 'button' );
    $reload.innerText = "Reload";
    $reload.addEventListener( 'click', () => { window.location.reload(); } );
    $message.appendChild( $reload );

    // the camera controls capture the pointer on the main view, which would
    // swallow the button's click
    $message.addEventListener( 'pointerdown', ( event ) => { event.stopPropagation(); } );

    this.main_canvas.appendChild( $message );
    this.$deviceLostMessage = $message;
    this.debugVerbose( `Device lost (${ info?.api }): ${ info?.message }` );
  }

  dispose(){
    super.dispose();

    // The Inspector is mounted on the page, outside `$el`; remove it first so
    // a failure further down can't leave it behind
    if( this.inspector ) {
      this.inspector.domElement.remove();
    }

    // Remove all objects, listeners, and dispose all
    this._disposed = true;
    this.activated = false;
    this.clearFocusModeTarget();
    this.animParameters.dispose();

    // Remove listeners
    this.trackball.removeEventListener( "start", this._onTrackballStarted );
    this.trackball.removeEventListener( "change", this._onTrackballChanged );
    this.trackball.removeEventListener( "end", this._onTrackballEnded );
    this.$el.removeEventListener( 'viewerApp.mouse.enterViewer', this._activateViewer );
    this.$el.removeEventListener( 'viewerApp.mouse.leaveViewer', this._deactivateViewer );
    this.$el.removeEventListener( 'viewerApp.mouse.mousedown', this._onMouseDown );
    this.$el.removeEventListener( 'viewerApp.captureOnce', this._onCaptureOnce );
    // this.$mainCanvas.removeEventListener( 'mousemove', this._onMouseMove );
    this.trackball.enabled = false;
    this.trackball.dispose();

    // Drop the loaded data: every instance hears this and frees itself
    this.clear_all();

    // ... leaving only what this canvas built, which nothing else will free.
    // `crossArrowHelper`'s geometries are three's, shared with every other
    // `ArrowHelper` on the page, so only its materials are ours to dispose.
    // Guarded as a block: the renderers below hold a GPU device each, and on a page
    // that caches several viewers those must be released even if this part fails.
    try {
      this.crosshairGroup.children.forEach(( lineSegments ) => {
        lineSegments.geometry.dispose();
        lineSegments.material.dispose();
      });
      this.crossArrowHelper.children.forEach(( child ) => { child.material.dispose(); });
      this.crosshairCompass.dispose();
      this.compass.dispose();
      this.rulerHelper.dispose();
      this.focusModeMarker.dispose();
      this.highlightBox.dispose();
      this.bounding_box.dispose();
      this.highlightTarget.geometry.dispose();
      this.highlightTarget.material.dispose();
    } catch (e) {
      console.warn( "Failed to dispose the viewer's built-in objects", e );
    }

    // dispose scene
    // this.scene.dispose();
    this.scene = null;

    // Remove el
    this.$el.innerHTML = '';

    // How to dispose renderers? Not sure
    this.domContext = null;
    this.domContextWrapper = null;
    // the side views first: a borrowed renderer must still be around while they
    // release the canvas targets they hold on it
    this.sideCanvasList.coronal.dispose();
    this.sideCanvasList.axial.dispose();
    this.sideCanvasList.sagittal.dispose();
    this.volumePass.dispose();
    this.main_renderer.dispose();

  }

  /**
   * Drops the current subject's data, leaving the canvas usable for the next one.
   *
   * The scene is never walked. Announcing the teardown is all this has to do: every
   * instance listens and frees what it built, because only the instance knows what
   * that is. Walking the graph meant guessing from each `Object3D`'s `.geometry` and
   * `.material`, which freed resources the viewer does not own -- three shares one
   * geometry across every `Sprite` and every `ArrowHelper` -- and so destroyed the
   * buffers behind the built-in components that have to survive: the ruler, the
   * highlight box, the compass, the crosshair and the focus marker.
   *
   * What is left below belongs to the canvas: its registries and scene state.
   */
  clear_all(){
    // synchronous, so the instances are gone by the time this returns
    this.dispatch( _clearScene );

    // Stop showing information of any selected objects
    this.object_chosen=undefined;
    this.clearFocusModeTarget();
    this.clickable.clear();
    this.clickableArray.length = 0;
    this.title = undefined;

    // Group nodes are plain `Object3D`s built by `_addBasicGroup`: nothing to free,
    // they just have to leave the scene. `DataCube` re-parents its group onto
    // `crosshairGroup`, so detach from whatever the current parent is.
    this.group.forEach((g) => {
      try {
        g.removeFromParent();
      } catch (e) {}
    });

    this.threebrain_instances.clear();
    this.group.clear();
    this.mesh.clear();

    this.subject_codes.length = 0;
    this.electrodes.clear();
    this.electrodePrototypes.clear();
    this.slices.clear();
    this.ct_scan.clear();
    this.surfaces.clear();
    this.atlases.clear();
    this.tracts.clear();
    this.textDecorators.clear();

    this.state_data.clear();
    this.shared_data.clear();
    this.colorMaps.clear();
    // this._mouse_click_callbacks['side_viewer_depth'] = undefined;

    this.debugVerbose('TODO: Need to dispose animation clips');
    this.animation_clips.clear();

    // set default values
    this._crosshairPosition.set( 0, 0, 0 );

  }

  clearElectrodes( subjectCode ) {
    if(typeof subjectCode !== "string" ) {
      subjectCode = this.get_state("target_subject");
    }
    this.object_chosen=undefined;

    // Scoped to one subject, so this cannot use the all-or-nothing scene event; the
    // electrode still frees itself, and `_dispose` does the registry bookkeeping.
    const deleteElectrode = (obj) => {
      if(!obj) { return; }
      const inst = getThreeBrainInstance( obj );
      if(!inst) { return; }
      inst.object.removeFromParent();
      inst._dispose();
    };

    const electrodeList = this.electrodes.get(subjectCode);
    if( electrodeList && typeof electrodeList === "object" ) {
      for(let k in electrodeList) {
        const inst = getThreeBrainInstance( electrodeList[ k ] );
        try {
          deleteElectrode( electrodeList[ k ] );
        } catch (e) {}
        delete electrodeList[ k ];
      }
    }

    const prototypeList = this.electrodePrototypes.get(subjectCode);
    if( prototypeList && typeof prototypeList === "object" ) {
      for(let k in prototypeList) {
        const inst = getThreeBrainInstance( prototypeList[ k ] );
        try {
          deleteElectrode( prototypeList[ k ] );
        } catch (e) {}
        delete prototypeList[ k ];
      }
    }

  }



  /*---- Events -------------------------------------------------------------*/
  setControllerValue ({ name , value , folderName, immediate = true } = {}) {
    this.dispatch({
      type : "viewerApp.controller.setValue",
      data : {
        name : name,
        value: value,
        folderName : folderName
      },
      immediate : immediate
    });
  }
  setControllerValues ({ data, immediate = true } = {}) {
    this.dispatch({
      type : "viewerApp.controller.setValue",
      data : data,
      immediate : immediate
    });
  }

  zoomIn(rate = CONSTANTS.MAIN_CAMERA_ZOOM_SPEED) {
    if ( typeof rate !== "number" || !isFinite(rate) ) { return; }

    let zoom = this.mainCamera.zoom * rate;

    if( zoom > CONSTANTS.MAIN_CAMERA_MAX_ZOOM ) {
      zoom = CONSTANTS.MAIN_CAMERA_MAX_ZOOM; 
    } else if ( zoom < CONSTANTS.MAIN_CAMERA_MIN_ZOOM ) {
      zoom = CONSTANTS.MAIN_CAMERA_MIN_ZOOM;
    }

    this.mainCamera.zoom = zoom;
    this.mainCamera.updateProjectionMatrix();
    this.needsUpdate = true;
    
  }

  zoomOut(rate = CONSTANTS.MAIN_CAMERA_ZOOM_SPEED) {
    if ( typeof rate !== "number" || !isFinite(rate) ) { return; }

    let zoom = this.mainCamera.zoom / rate;

    if( zoom > CONSTANTS.MAIN_CAMERA_MAX_ZOOM ) {
      zoom = CONSTANTS.MAIN_CAMERA_MAX_ZOOM; 
    } else if ( zoom < CONSTANTS.MAIN_CAMERA_MIN_ZOOM ) {
      zoom = CONSTANTS.MAIN_CAMERA_MIN_ZOOM;
    }

    this.mainCamera.zoom = zoom;
    this.mainCamera.updateProjectionMatrix();
    this.needsUpdate = true;
    
  }

  /**
   * How far (mm) a drawn streamline may stray from its points, or 0 to draw
   * every point (`Line Simplify Factor`). Each bundle rebuilds its geometry,
   * which is far too expensive for a slider to do on every step, so this goes
   * out throttled: during a drag only the value it rests on is acted on.
   */
  setStreamlineSimplify({ tolerance, immediate = false } = {}) {
    // read by bundles that are created later
    this.set_state( 'streamline_simplify_tolerance', tolerance );
    this.dispatch({
      type : "viewerApp.canvas.setStreamlineSimplify",
      data : { tolerance : tolerance },
      immediate : immediate
    });
  }

  setStreamlineHighlight({
    mode, distanceToTargetsThreshold, fadedLinewidth,
    forceUpdate = false, immediate = true
  } = {}) {
    let defaultConfig = this.get_state('streamline_highlight');
    if( !defaultConfig || typeof defaultConfig !== 'object' ) {
      defaultConfig = {};
      this.set_state('streamline_highlight', defaultConfig);
    }
    if( typeof mode !== 'string' ) {
      mode = defaultConfig.mode ?? 'none';
    }
    if( typeof distanceToTargetsThreshold !== 'number' ) {
      distanceToTargetsThreshold = defaultConfig.distanceToTargetsThreshold ?? 1;
    }
    if( distanceToTargetsThreshold < 0 ) { distanceToTargetsThreshold = 0; }

    if( typeof fadedLinewidth !== 'number' ) {
      fadedLinewidth = defaultConfig.fadedLinewidth ?? 0.01;
    }
    if( fadedLinewidth < 0 ) { fadedLinewidth = 0; }

    defaultConfig.mode = mode;
    defaultConfig.distanceToTargetsThreshold = distanceToTargetsThreshold;
    defaultConfig.fadedLinewidth = fadedLinewidth;
    defaultConfig.forceUpdate = forceUpdate;

    this.dispatch({
      type : "viewerApp.canvas.setStreamlineHighlight",
      data : defaultConfig,
      immediate : immediate
    });
  }

  setSliceCrosshair({x, y, z, immediate = true, centerCrosshair = false} = {}) {

    const prevPosition = this._tmpVec3.copy( this._crosshairPosition );

    // set sagittal
    if( typeof x === "number" ) {
      if( x > 128 ) { x = 128; }
      if( x < -128 ) { x = -128; }
      this._crosshairPosition.x = x;
    }

    // set coronal
    if( typeof y === "number" ) {
      if( y > 128 ) { y = 128; }
      if( y < -128 ) { y = -128; }
      this._crosshairPosition.y = y;
    }

    // set axial
    if( typeof z === "number" ) {
      if( z > 128 ) { z = 128; }
      if( z < -128 ) { z = -128; }
      this._crosshairPosition.z = z;
    }

    if ( prevPosition.distanceToSquared( this._crosshairPosition ) > 0.0001 ) {
      this._previousCrosshairPosition.copy( prevPosition );
    }

    this.crosshairGroup.position.copy( this._crosshairPosition );
    this.crosshairCompass.position.copy( this._crosshairPosition );
    this.crossArrowHelper.position.copy( this._crosshairPosition );

    this.dispatch({
      type : "viewerApp.canvas.setSliceCrosshair",
      data : {
        x : x, y : y, z : z,
        center: centerCrosshair,
        text: this.getCrosshairText()
      },
      immediate : true
    });
    this.needsUpdate = true;
  }

  /**
   * The slice panels' footer: the value at the crosshair of the volume
   * selected in `Voxel Type`, or, with none selected, of the MRI slices.
   */
  getCrosshairText() {
    const volume = this.get_state( "activeDataCube2Instance" );
    if( volume && volume.isDataCube2 ) {
      return volume.getCrosshairValue( this._crosshairPosition );
    }
    const slices = this.get_state( "activeSliceInstance" );
    if( slices && slices.isDataCube ) {
      return slices.getCrosshairValue( this._crosshairPosition );
    }
    return "";
  }

  rewindCrosshair({ centerCrosshair = true } = {}) {
    const v = this._previousCrosshairPosition;
    this.setSliceCrosshair({
      x : v.x,
      y : v.y,
      z : v.z,
      centerCrosshair : centerCrosshair,
    });
  }

  setCrosshairGap(size = 0) {
    const halfSize = size > 0 ? (size / 2.) : 0;

    // -1024, 0, 0, -halfSize, 0, 0, halfSize, 0, 0, 1024, 0, 0
    const chLRPosAttr = this.crosshairGroup.LR.geometry.getAttribute("position");
    chLRPosAttr.array[ 3 ] = -halfSize;
    chLRPosAttr.array[ 6 ] = halfSize;
    chLRPosAttr.needsUpdate = true;

    // 0, -1024, 0, 0, -halfSize, 0, 0, halfSize, 0, 0, 1024, 0
    const chPAPosAttr = this.crosshairGroup.PA.geometry.getAttribute("position");
    chPAPosAttr.array[ 4 ] = -halfSize;
    chPAPosAttr.array[ 7 ] = halfSize;
    chPAPosAttr.needsUpdate = true;

    // 0, 0, -1024, 0, 0, -halfSize, 0, 0, halfSize, 0, 0, 1024
    const chISPosAttr = this.crosshairGroup.IS.geometry.getAttribute("position");
    chISPosAttr.array[ 5 ] = -halfSize;
    chISPosAttr.array[ 8 ] = halfSize;
    chISPosAttr.needsUpdate = true;

    this.needsUpdate = true;
  }

  setVoxelRenderDistance({ distance, immediate = true } = {}) {
    if( distance && typeof distance === "object" ) {
      // the `Frustum` controller and R both come through here; recorded for
      // readers such as `snapCrosshairToNearestClickable`
      if( typeof distance.near === "number" ) {
        this.set_state( "frustum_near", Math.abs( distance.near ) );
      }
      if( typeof distance.far === "number" ) {
        this.set_state( "frustum_far", Math.abs( distance.far ) );
      }
      this.dispatch({
        type : "viewerApp.canvas.setVoxelRenderDistance",
        data : {
          distance: distance
        },
        immediate : immediate
      });
    }
  }

  // callbacks
  handle_resize(width, height, lazy = false, center_camera = false){

    if ( this._disposed ) { return; }
    if ( width === undefined ) {
      width = this.client_width;
      height = this.client_height;
    } else {
      this.client_width = width;
      this.client_height = height;
    }

    // console.debug('width: ' + width + '; height: ' + height);

    if ( lazy ) {

      this.trackball.handleResize();
      this.needsUpdate = true;
      return;

    }

    const pixelRatio = this.pixel_ratio[0];
    const mainWidth = width, 
          mainHeight = height;
    
    this.main_canvas.style.width = mainWidth + 'px';
    this.main_canvas.style.height = mainHeight + 'px';

    this.mainRendererInterface.setSize( mainWidth, mainHeight );
    
    if( this.domElement.width != mainWidth * pixelRatio ){
      this.domElement.width = mainWidth * pixelRatio;
      this.domElement.style.width = mainWidth + 'px';
    }

    if( this.domElement.height != mainHeight * pixelRatio ){
      this.domElement.height = mainHeight * pixelRatio;
      this.domElement.style.height = mainHeight + 'px';
    }

    this.video_canvas.height = mainHeight / 4;

    this.trackball.handleResize();

    this.needsUpdate = true;

    // Because when panning controls, we actually set views, hence need to calculate this smartly
    // Update: might not need change
    if( center_camera ){
      this.mainCamera.reset({ fov : true, position : false, zoom : false });
    }else{
      this.mainCamera.handleResize();
    }
    


  }

  /*---- Setter/getters -----------------------------------------------------*/
  global_data(data_name){
    const gp = this.group.get("__global_data");
    let re = null;
    // group exists
    if(gp && gp.userData.group_data !== null && gp.userData.group_data.hasOwnProperty(data_name)){

      re = gp.userData.group_data[data_name];
    }

    return(re);

  }

  // Get data from some geometry settings. Try to get from geom first, then get from group
  get_data(data_name, from_geom, group_hint){

    const m = this.mesh.get( from_geom );
    let re, gp;

    if( m ){
      if(m.userData.hasOwnProperty(data_name)){
        // Object itself own the property, no group needs to go to
        return(m.userData[data_name]);
      }else{
        let g = m.userData.construct_params.group;
        if(g !== null){
          let group_name = g.group_name;
          gp = this.group.get( group_name );
          // set re
        }
      }
    }else if(group_hint !== undefined){
      let group_name = group_hint;
      gp = this.group.get( group_name );
      // set re

    }else if(this.debug){
      console.error('Cannot find data with name ' + from_geom + ' at group ' + group_hint);
    }

    // group exists
    if(gp && gp.userData.group_data !== null && gp.userData.group_data.hasOwnProperty(data_name)){

      re = gp.userData.group_data[data_name];
    }

    return(re);
  }


  // Canvas state
  set_state( key, val ) {
    const oldValue = this.state_data.get( key );
    if( oldValue !== val ) {
      this.debugVerbose(`[ViewerCanvas] setting state [${key}]`);
      this.state_data.set(key, val);
      this.dispatch( _stateDataChangeEvent );
    }
  }
  get_state( key, missing = undefined ) {
    if( this.state_data ) {
      return(get_or_default( this.state_data, key, missing ));
    } else {
      return( missing );
    }
  }

  // Font size magnification (R's `cex`)
  setFontSize( magnification = 1 ){
    this._fontMagnification = magnification;
    this.set_state("font_magnification", magnification);
    this._applyFontSize();
  }

  /**
   * Sizes the text drawn on the 3D view: base size x pixel ratio x `cex` x the
   * layout's scale. In a `sliceview-*` layout the scale is the 3D view's height
   * over the viewer's, so the text shrinks with the panel; in `3dview` it is 1.
   * The title has never followed `cex`, only the layout.
   */
  _applyFontSize() {
    const layoutScale = this._layoutFontScale ?? 1,
          scale = this.pixel_ratio[0] * layoutScale,
          size = ( base, s ) => Math.max( 1, Math.round( base * s ) );
    const textScale = scale * ( this._fontMagnification ?? 1 );
    this._lineHeight_normal = size( 24, textScale );
    this._lineHeight_small = size( 20, textScale );
    this._fontSize_normal = size( 20, textScale );
    this._fontSize_small = size( 16, textScale );
    this._lineHeight_legend = size( 20, textScale );
    this._fontSize_legend = size( 16, textScale );
    this._lineHeight_title = size( 25, scale );
    this._fontSize_title = size( 20, scale );
    this.needsUpdate = true;
  }

  // Get mouse position (normalized)
  updateRaycast() {
    if( !this.activated ) { return; }
    if( !this._mouseEvent ) { return; }

    const event = this._mouseEvent;

    if( !event.offsetX && !event.offsetY ){
      // Firefox, where offsetX,Y are always 0
      const rect = this.domElement.getBoundingClientRect();
      this.mousePositionOnScreen.x = 2 * (event.clientX - rect.x) / rect.width - 1;
      // three.js origin is from bottom-left while html origin is top-left
      this.mousePositionOnScreen.y = 2 * (rect.y - event.clientY) / rect.height + 1;
    } else {
      this.mousePositionOnScreen.x = ( event.offsetX / this.domElement.clientWidth ) * 2 - 1;
      this.mousePositionOnScreen.y = - ( event.offsetY / this.domElement.clientHeight ) * 2 + 1;
    }
    this.mouseRaycaster.setFromCamera( this.mousePositionOnScreen, this.mainCamera );
    return this.mouseRaycaster;
  }

  /**
   * Places the 3D view and the slice panels as `computeViewLayout()` says. In
   * `3dview` the 3D view stays in the page flow, and the panels float over it
   * where the user left them; in a `sliceview-*` layout every view is placed
   * absolutely, the panels are locked in their cells, and the 3D view is
   * framed in the foreground color.
   */
  applyViewLayout( layout ) {
    const wasTiled = !!( this.viewLayout && this.viewLayout.slices );
    this.viewLayout = layout;

    const main = layout.main,
          style = this.main_canvas.style;
    if( layout.slices ) {
      style.position = 'absolute';
      style.left = `${ main.left }px`;
      style.top = `${ main.top }px`;
    } else {
      style.position = '';
      style.left = '';
      style.top = '';
    }
    this.main_canvas.classList.toggle( 'framed', !!layout.slices );
    this.handle_resize( main.width, main.height );

    // the text on the 3D view shrinks with it
    const layoutFontScale = layout.slices ? main.height / layout.view.height : 1;
    if( layoutFontScale !== this._layoutFontScale ) {
      this._layoutFontScale = layoutFontScale;
      this._applyFontSize();
    }

    [ "coronal", "axial", "sagittal" ].forEach( ( type ) => {
      const sideCanvas = this.sideCanvasList[ type ];
      if( layout.slices ) {
        const cell = layout.slices[ type ];
        sideCanvas.locked = true;
        sideCanvas.setDimension({
          width   : cell.width,
          height  : cell.height,
          offsetX : cell.left,
          offsetY : cell.top
        });
      } else if( wasTiled ) {
        // back to the floating column, as a double-click on the header does
        sideCanvas.locked = false;
        sideCanvas.reset({ zoomLevel : false, position : true, size : true });
      }
    });
    this.needsUpdate = true;
  }

  // Whether the slice panels float over the left edge of the 3D view, which
  // the text drawn on it and the captures have to leave room for
  get sideCanvasOverlaysMain() {
    return this.sideCanvasEnabled &&
      ( !this.viewLayout || this.viewLayout.mode === "3dview" );
  }

  // -------- Camera, control trackball ........
  resetSideCanvas({
    width, zoomLevel = true, position = false,
    coronal = true, axial = true, sagittal = true
  } = {}) {
    // A tiled layout decides where the panels go and how big they are
    if( this.viewLayout && this.viewLayout.slices ) {
      [ "coronal", "axial", "sagittal" ].forEach( ( type ) => {
        if( { coronal, axial, sagittal }[ type ] ) {
          this.sideCanvasList[ type ].reset({
            zoomLevel : zoomLevel,
            position  : false,
            size      : false,
            crosshair : true
          });
        }
      });
      return;
    }
    if( typeof width !== 'number' ) {
      width = this._sideCanvasCSSWidth;
    }
    if( width * 3 > this.client_height ){
      width = Math.floor( this.client_height / 3 );
    }
    this.side_width = width;

    // Resize side canvas, make sure this.side_width is proper
    let pos = asArray( position );
    if( pos.length == 2 ) {
      const bounding = this.$el.getBoundingClientRect();
      const offsetX = Math.max( -bounding.x, pos[0] );
      let offsetY = Math.max( -bounding.y, pos[1] );
      if( coronal ) {
        this.sideCanvasList.coronal.reset({
          zoomLevel : zoomLevel,
          position : [ offsetX, offsetY ],
          crosshair: true
        });
      }
      offsetY += width;
      if( axial ) {
        this.sideCanvasList.axial.reset({
          zoomLevel : zoomLevel,
          position : [ offsetX, offsetY ],
          crosshair: true
        });
      }
      offsetY += width;
      if( sagittal ) {
        this.sideCanvasList.sagittal.reset({
          zoomLevel : zoomLevel,
          position : [ offsetX, offsetY ],
          crosshair: true
        });
      }
      offsetY += width;
    } else {
      if( coronal ) {
        this.sideCanvasList.coronal.reset({
          zoomLevel : zoomLevel,
          position : position,
          crosshair: true
        });
      }
      if( axial ) {
        this.sideCanvasList.axial.reset({
          zoomLevel : zoomLevel,
          position : position,
          crosshair: true
        });
      }
      if( sagittal ) {
        this.sideCanvasList.sagittal.reset({
          zoomLevel : zoomLevel,
          position : position,
          crosshair: true
        });
      }
    }

  }

  enableSideCanvas(){
	  // Add side renderers to the element
	  this.sideCanvasEnabled = true;
	  this.sideCanvasList.coronal.enabled = true;
	  this.sideCanvasList.axial.enabled = true;
	  this.sideCanvasList.sagittal.enabled = true;

	  this.needsUpdate = true;
	}
	disableSideCanvas(force = false){
	  this.sideCanvasEnabled = false;
	  this.sideCanvasList.coronal.enabled = false;
	  this.sideCanvasList.axial.enabled = false;
	  this.sideCanvasList.sagittal.enabled = false;

	  this.needsUpdate = true;
	}

  /*---- Choose & highlight objects -----------------------------------------*/

  focusObject( m = undefined, {
    helper = false, auto_unfocus = false,
    intersectPoint = null
  } = {} ){

    if( m ){
      /*if( this.object_chosen ){
        this.highlight( this.object_chosen, true );
      }*/
      this.object_chosen = m;
      this._last_object_chosen = m;

      const inst = getThreeBrainInstance( m );
      if( inst && inst.isElectrode ) {
        // A caller that names an electrode but no point (`,`/`.`, R's
        // `set_focused_electrode`, the `Highlight Box` toggle) focuses the
        // contact already focused, or the first one, so the box still shows
        if( !intersectPoint ) {
          const contacts = Array.isArray( inst.contactCenter ) ? inst.contactCenter : [];
          const contact = contacts[ inst.state.focusedContact ] ?? contacts[ 0 ];
          intersectPoint = contact ?
            inst.object.localToWorld( new Vector3().copy( contact ) ) :
            inst.object.getWorldPosition( new Vector3() );
        }

        // let electrode know where clicked so it can update the contact list
        inst.focusContactFromWorld( intersectPoint );

        if( intersectPoint ) {
          if( this.get_state("sideCameraTrackMainCamera") === "snap-to-electrode" ) {
            intersectPoint.centerCrosshair = true;
          }
          this.highlightTarget.position.copy( intersectPoint );
          const radius = intersectPoint.radius ?? 1.0;
          this.highlightTarget.scale.set(radius, radius, radius);
          this.highlightTarget.chanNum = intersectPoint.chanNum;

          this.highlight( this.highlightTarget, false );
        } else {
          this.highlight( null, true );
        }
        /*
        if( inst.contactCenter.length === 1 ) {
          // one contact case
          this.highlight( this.object_chosen, false );
        } else {
          if( intersectPoint ) {
            this.highlight( this.highlightTarget, false );
          } else {
            this.highlight( null, true );
          }
        }*/
      } else {
        this.highlight( this.object_chosen, false );
      }
      this.animParameters.updateFocusedInstance( inst );
    } else {
      if( auto_unfocus ){
        if( this.object_chosen ) {
          this.highlight( this.object_chosen, true );
          this.animParameters.updateFocusedInstance( undefined );
          this.object_chosen = undefined;
          this.instanceChosen = undefined;
        }
      }
    }

    this.needsUpdate = true;

    this.dispatch( _newObjectFocusedEvent );
    return intersectPoint;
  }

  /**
   * Focus `m` as a click does. A right-click, the backtick, or the
   * snap-to-electrode slice mode also moves the crosshair onto the focused
   * point (for an electrode, its nearest contact).
   */
  focusObjectAndCrosshair( m, { intersectPoint = null, setCrosshair = false, centerCrosshair = true } = {} ) {
    const crosshairPosition = this.focusObject( m, { intersectPoint : intersectPoint } );
    if( crosshairPosition && ( setCrosshair || crosshairPosition.centerCrosshair ) ) {
      crosshairPosition.centerCrosshair = centerCrosshair;
      this.setSliceCrosshair( crosshairPosition );
    }
    return crosshairPosition;
  }

  /**
   * The clickable object nearest a world (tkrRAS) point, as answered by each
   * instance's `distanceTo`.
   *
   * @returns {Object|null} `{ object, point, distance }`, or `null` when nothing
   *    lies within `maxDistance`
   */
  nearestClickable( worldPosition, maxDistance = Infinity ) {
    let best = null;
    this.threebrain_instances.forEach(( inst ) => {
      if( typeof inst.distanceTo !== "function" ) { return; }
      const hit = inst.distanceTo({
        worldPosition : worldPosition,
        clickableOnly : true,
        // only something closer than the current best is of interest
        maxDistance   : best ? best.distance : maxDistance,
      });
      if( hit && ( !best || hit.distance < best.distance ) ) {
        best = hit;
      }
    });
    return best;
  }

  /**
   * Focus the clickable object nearest the crosshair and move the crosshair
   * onto it, as a right-click on it would (the backtick key).
   *
   * The search reaches the farther frustum distance of the side views plus
   * `crosshair-snap-margin`, since a contact's shell can show in a slice while
   * its center sits outside the frustum; it never reaches past
   * `crosshair-snap-max-distance`, whatever the frustum.
   */
  snapCrosshairToNearestClickable() {
    const near = Math.abs( this.get_state( "frustum_near", 2 ) ),
          far  = Math.abs( this.get_state( "frustum_far", 2 ) );
    const maxDistance = Math.min(
      Math.max( near, far ) + CONSTANT_GEOM_PARAMS[ "crosshair-snap-margin" ],
      CONSTANT_GEOM_PARAMS[ "crosshair-snap-max-distance" ]
    );

    const hit = this.nearestClickable( this._crosshairPosition, maxDistance );
    if( !hit ) { return; }

    this.focusObjectAndCrosshair( hit.object, {
      intersectPoint  : hit.point,
      setCrosshair    : true,
      centerCrosshair : false,
    });
    return hit;
  }

  /*
  * @param reset whether to reset (hide) box that is snapped to m
  */
  highlight( m, reset = false ){
    if( reset ) {
      this.highlightBox.visible = false;
      return ;
    }

    const highlightBoxDisabled = get_or_default(
      this.state_data,
      'highlight_disabled',
      false
    );

    // use bounding box with this.highlightBox
    if( highlightBoxDisabled || !m || !( m.isObject3D || m.isVector3 ) ){
      this.highlightBox.visible = false;
      return ;
    }
    if( m.isObject3D ) {
      this.highlightBox.setFromObject( m );
    } else {
      this.highlightBox.visible = false;
      return;
      // this.highlightTarget.position.copy( m );
      // this.highlightBox.setFromObject( this.highlightTarget );
    }
    if( !this.highlightBox.userData.added ){
      this.highlightBox.userData.added = true;
      this.add_to_scene( this.highlightBox, true );
    }

    this.highlightBox.visible = true;

  }

  /*---- Colors, animations, media ------------------------------------------*/
  createColorMap({
    dataName,           // data value
    displayName,        // display name
    controlColors,      // array of colors (key colors) or color name
    isContinuous = true,
    timeRange = null,   // time range where the color map is valid

    valueRange = null,  // for continuous
    hardRange = null,   // for continuous values that have theoretical boundaries

    valueKeys = null,   // for discrete  values
  } = {}){

    if( typeof dataName !== "string" ) { return; }

    const cmap = new NamedLut({
      colormap    : controlColors,
      continuous  : isContinuous,
      name        : typeof displayName === "string" ? displayName : dataName
    })

    if( Array.isArray( timeRange ) && timeRange.length > 0 ) {
      cmap.setTimeRange( timeRange[0], timeRange[1] );
    } else {
      cmap.setTimeRange( timeRange );
    }

    if( cmap.isContinuous ) {
      if( Array.isArray( hardRange ) && hardRange.length == 2 ) {
        cmap.setDataMin( hardRange[0] );
        cmap.setDataMax( hardRange[1] );
      }
      cmap._defaultMinV = valueRange[0];
      cmap._defaultMaxV = valueRange[1];
      cmap.setMin( valueRange[0] );
      cmap.setMax( valueRange[1] );
    } else {
      cmap.setKeys( valueKeys );
    }

    this.colorMaps.set( dataName, cmap );

  }

  switchColorMap( dataName, updateTimeRange = true ) {

    this.needsUpdate = true;

    let cmap = undefined;
    if( dataName ) {
      this.set_state( 'color_map', dataName );
      cmap = this.colorMaps.get( dataName );

      if( cmap && cmap.hasTimeRange ){
        this.set_state( 'time_range_min', cmap.minTime );
        this.set_state( 'time_range_max', cmap.maxTime );
      } else {
        this.set_state( 'time_range_min', 0 );
        this.set_state( 'time_range_max', 1 );
      }
    } else {
      cmap = this.colorMaps.get( this.get_state( 'color_map', '' ) );
    }

    if( updateTimeRange ) {
      this.updateTimeRange();
    }

    return cmap;
  }

  currentColorMap() {
    return this.colorMaps.get( this.get_state( 'color_map', '' ) );
  }

  setColorMapControlColors(colors, dataName) {
    let cmap;
    if( typeof dataName !== "string" ) {
      cmap = this.currentColorMap();
    } else {
      cmap = this.colorMaps.get( dataName );
    }

    if(!cmap) { return; }

    cmap.updateColorMap( colors );
    this.dispatch( _colorMapChanged );
    this.needsUpdate = true;
  }

  /**
   * Sizes electrode contacts by a continuous variable (`Radius Value`). A value
   * at `range[0]` draws its contact with radius `ratio[0]`, one at `range[1]`
   * with `ratio[1]`, and the middle value the middle radius; on each side of
   * the middle the log of the radius is linear in the value, and outside the
   * range it clamps. Ratios are radii in mm, or multiples of each contact's own
   * radius when `relative`; no contact goes below the smallest radius its own
   * radius allows (`CONSTANTS.GEOMETRY["electrode-radius-min-by-size"]`).
   * Without a variable or a `ratio`, contacts keep their own radii.
   *
   * Fields left out keep their stored value; `range: null`, or a new variable
   * without a range, takes the variable's default range. Stored for electrodes
   * created later.
   */
  setElectrodeRadius({ variable, range, ratio, relative } = {}) {
    const isPair = ( x ) => Array.isArray( x ) && x.length === 2 && x.every( Number.isFinite );
    const config = {
      variable  : "[None]",
      range     : null,
      ratio     : null,
      relative  : false,
      ...this.get_state( 'electrode_radius' ),
    };
    if( typeof variable === "string" && variable !== config.variable ) {
      config.variable = variable;
      if( range === undefined ) { range = null; }
    }
    if( range !== undefined ) { config.range = range; }
    if( ratio !== undefined ) { config.ratio = ratio; }
    if( typeof relative === "boolean" ) { config.relative = relative; }

    if( !isPair( config.ratio ) ) { config.ratio = null; }
    const cmap = this.colorMaps.get( config.variable );
    if( cmap && cmap.isContinuous ) {
      if( !isPair( config.range ) ) {
        config.range = [ cmap._defaultMinV, cmap._defaultMaxV ];
      }
    } else {
      config.variable = "[None]";
      config.range = null;
    }

    this.set_state( 'electrode_radius', config );
    this.dispatch({
      type : "viewerApp.electrodes.radiusChanged",
      data : config,
      immediate : true
    });
    this.needsUpdate = true;
    return config;
  }

  switch_media( name ){
    this.video_canvas._playing = false;
    this.video_canvas.pause();
    this.video_canvas.currentTime = 0;
    this.video_canvas._enabled = false;

    const media_content = this.shared_data.get(".media_content");
    if( !media_content ){ return; }
    const content = media_content[ name ];
    if( !content ){ return; }
    // name (animation name), durtion, time_start, asp_ratio, url
    // set this.video_canvas;
    const video_height = this.video_canvas.height;
    this.video_canvas.src = content.url;
    this.video_canvas._time_start = content.time_start;
    this.video_canvas._asp_ratio = content.asp_ratio || (16/9);
    this.video_canvas._duration = content.duration || Infinity;
    this.video_canvas._name = content.name;
    this.video_canvas._enabled = true;

  }

  start_video( speed, video_time ){
    if( speed < 0.1 ){
      this.pause_video( video_time );
      return;
    }
    if( this.video_canvas.playbackRate !== speed ){
      this.video_canvas.playbackRate = speed;
    }

    if( !this.video_canvas._playing ) {
      this.video_canvas._playing = true;
      this.video_canvas.play(() => {
        this.video_canvas.currentTime = video_time.toFixed(2);
      });
    }
  }

  pause_video( video_time ){
    if( this.video_canvas._playing || !this.video_canvas.paused ){
      this.video_canvas._playing = false;
      this.video_canvas.pause();
    }

    if ( video_time !== undefined ){
      const delta = Math.abs(parseFloat(this.video_canvas.currentTime) - video_time);
      if( delta > 0.05 ){
        this.video_canvas.currentTime = video_time.toFixed(2);
      }
      // this.video_canvas.currentTime = video_time.toFixed(2);
    }
  }

  /*---- Update function at each animationframe -----------------------------*/

  // Animation-related:
  incrementTime(){
    this.timeChanged = this.animParameters.incrementTime();
  }

  // set renderer's flag (persistLevel):
  // 0: render once at next cycle

  updateRenderFlag() {
    if( this.needsUpdate === undefined ) { return; }
    let persistLevel = this.needsUpdate;
    this.needsUpdate = undefined;
    if( persistLevel ) {
      this._sideViewsNeedUpdate = true;
    }

    if( persistLevel === true ) {
      persistLevel = CanvasState.RenderOnce;
    } else if ( persistLevel === false ) {
      persistLevel = CanvasState.NoRender;
    } else if ( typeof persistLevel !== "number" ) {
      return;
    }
    if( !persistLevel ){
      this.setRenderFlag( CanvasState.NoRender, null, "canvas.updateRenderFlag (no persist)" );
      // this._renderFlag = CanvasState.NoRender;
      return;
    }
    if( persistLevel < 0 ) {
      persistLevel = this._renderFlag & ((-persistLevel) ^ CanvasState.Mask);
    } else {
      persistLevel = this._renderFlag | (persistLevel & CanvasState.Mask);
    }

    this.setRenderFlag( persistLevel | CanvasState.RenderOnce, "|", "canvas.updateRenderFlag" );
    // this._renderFlag = this._renderFlag | persistLevel | CanvasState.RenderOnce;
  }

  update(){

    if(
      this.scene.background &&
      this.scene.background.isDynamicBackgound
    ) {
      // no energy save
      this.scene.background.update();
    }

    this.updateRenderFlag();

    this.trackball.update();

    this.updateRenderFlag();

    this.updateCrosshairGroup();

    this.compass.update();

    this.rulerHelper.setTextScale( 1. / this.mainCamera.zoom );

    // the focus marker is a highlight, so it answers to the `Highlight Box`
    // controller; the info text has its own (`Info Text` / `info_text_disabled`)
    this.focusModeMarker.visible = this.hasFocusModeTarget &&
      !this.get_state( "highlight_disabled", false );
    this.focusModeMarker.update();

    // check if time has timeChanged
    this.threebrain_instances.forEach((inst) => {
      inst.update();
    });

    this.updateRenderFlag();
  }

  // re-render canvas to display additional information without 3D
  mapToCanvas(){
    const _width = this.domElement.width,
          _height = this.domElement.height;

    // Clear the whole canvas
    // this.domContext.fillStyle = this.background_color;
    // this.domContext.fillRect(0, 0, _width, _height);
    this.domContext.clearRect( 0, 0, _width, _height );

    // copy the main_renderer context. A WebGPU canvas does not preserve its
    // drawing buffer: it can only be read in the same task that rendered it, so
    // this must run synchronously right after the renderers draw, never after an
    // `await` or from a timer.
    if( this.capturer_recording ) {
      this.domContext.drawImage( this.$mainGLCanvas, 0, 0, _width, _height);

      if( this.sideCanvasOverlaysMain ){
        const sideWidth = this.side_width * this.pixel_ratio[0],
              sideHeight = sideWidth - this.pixel_ratio[0];

        this.domContext.drawImage(
          this.sideCanvasList.axial.$canvas,
          0, 0, sideWidth, sideWidth
        );
        this.domContext.drawImage(
          this.sideCanvasList.sagittal.$canvas,
          0, sideHeight, sideWidth, sideWidth
        );
        this.domContext.drawImage(
          this.sideCanvasList.coronal.$canvas,
          0, sideHeight * 2, sideWidth, sideWidth
        );

      }
    }

  }

  // Main render function, automatically scheduled
  render(){

    // the renderers throw until they are initialized; the render flags are kept,
    // and `rendererInitialized` requests a render once they are ready
    if( !this.rendererReady ) { return; }

    if( this._renderFlag == CanvasState.NoRender ) { return; }

    const _width = this.domElement.width;
    const _height = this.domElement.height;

    // Do not render if the canvas is too small
    // Do not change flags, wait util the state come back to normal
    if(_width <= 10 || _height <= 10) { return; }

    this._mainCameraPositionNormalized.copy( this.mainCamera.position ).normalize();

    // set electrode outline clearcoat value
    const renderOutlines = this.get_state( "outline_state", "auto" );
    let outlineThreshold = 0.0;
    // whether the outlines are restricted to contacts carrying values
    let outlineActiveOnly = false;
    if ( renderOutlines === "on" ) {
      outlineThreshold = CONSTANT_GEOM_PARAMS[ "electrode-outline-threhsold" ];
    } else if ( renderOutlines === "off" ) {
      outlineThreshold = 0.0;
    } else if ( renderOutlines === "active only" ) {
      outlineThreshold = CONSTANT_GEOM_PARAMS[ "electrode-outline-threhsold" ];
      outlineActiveOnly = true;
    } else {
      // auto: the active-only rule applies as well, unless no data is displayed
      // at all, in which case all the outlines are shown
      outlineActiveOnly = this.get_state( 'display_variable', "[None]" ) !== "[None]";

      const left_opacity = this.get_state( "surface_opacity_left", 1.0 );
      const right_opacity = this.get_state( "surface_opacity_right", 1.0 );
      const left_mtype = this.get_state( "material_type_left", "normal" );
      const right_mtype = this.get_state( "material_type_right", "normal" );

      if( (left_mtype === "normal" && left_opacity > 0.2 && left_opacity < 1) ||
          (left_mtype === "wireframe" && left_opacity > 0.1) ||
          (right_mtype === "normal" && right_opacity > 0.2 && right_opacity < 1) ||
          (right_mtype === "wireframe" && right_opacity > 0.1)
      ) {
        outlineThreshold = CONSTANT_GEOM_PARAMS[ "electrode-outline-threhsold" ];
      } else {
        outlineThreshold = 0.0;
      }
    }
    this.set_state( "electrode_clearcoat", outlineThreshold );
    this.set_state( "electrode_outline_active_only", outlineActiveOnly );

    // a volume the main view shows asks for it again in its `pre_render()`
    this.volumePass.requested = false;

    // Pre render all meshes
    this.mesh.forEach((m) => {
      const inst = m.userData.instance;
      if( inst && typeof inst === "object" && inst.isThreeBrainObject ) {
        try {
          inst.pre_render({
            target : CONSTANTS.RENDER_CANVAS.main,
            mainCameraPositionNormalized : this._mainCameraPositionNormalized,
          });
        } catch (e) {
          if( !this.__render_error ) {
            console.warn(e);
            this.__render_error = true;
          }
        }
      }
    });

    // Pre render all singletons
    this.singletons.forEach((s) => {

      if( s && typeof(s) === "object" && typeof s.pre_render === 'function' ) {
        try {
          s.pre_render();
        } catch (e) {
          if( !this.__render_error ) {
            console.warn(e);
            this.__render_error = true;
          }
        }
      }

    });

    // the volumes first, into their own target, which the main view's pass then
    // composites (see `VolumePass`)
    this.volumePass.render( this.scene, this.mainCamera );
    this.mainRendererInterface.render( this.scene, this.mainCamera );

    // A capture request (see `_onCaptureOnce`): the picture just drawn
    if( this._lastRendered !== undefined && this._lastRendered !== null ) {
      const request = this._lastRendered;
      this._lastRendered = undefined;
      try {
        const dataURI = this.$mainGLCanvas.toDataURL( "image/png" );
        if( !Array.isArray( request.views ) ) { request.views = []; }
        request.views.push({ canvas : this.$mainGLCanvas, dataURI : dataURI });
        request.dataURI = dataURI;
      } catch (e) {
        // left without `dataURI`: the page copies the canvases itself
      }
    }

    // The side views keep their last picture unless something besides the main
    // camera changed. A canvas that is not drawn into keeps showing its last
    // frame. They are always drawn while animating, while their cameras follow
    // the main camera, and while recording, which copies them every frame.
    const sideViewsNeedUpdate = this._sideViewsNeedUpdate ||
      ( this._renderFlag & CanvasState.Animate ) !== 0 ||
      this.capturer_recording ||
      this.get_state( "sideCameraTrackMainCamera", "canonical" ) !== "canonical";

    if( this.sideCanvasEnabled && sideViewsNeedUpdate ){

      this._sideViewsNeedUpdate = false;

      // Pre render all meshes
      this.mesh.forEach((m) => {
        const inst = m.userData.instance;
        if( inst && typeof inst === "object" && inst.isThreeBrainObject ) {
          try {
            inst.pre_render({ target : CONSTANTS.RENDER_CANVAS.side });
          } catch (e) {
            if( !this.__render_error ) {
              console.warn(e);
              this.__render_error = true;
            }
          }
        }
      });

      this.sideCanvasList.coronal.render();
      this.sideCanvasList.axial.render();
      this.sideCanvasList.sagittal.render();

      // A shared renderer is left pointed at the last side view, and its
      // `domElement`, size and pixel ratio follow whichever canvas that is.
      // Hand the main view back, so anything reading the renderer between
      // frames sees it.
      this.mainRendererInterface.activate();

    }



		// draw main and side rendered images to this.domElement (2d context)
		this.mapToCanvas();


		// Add additional information
    // const _pixelRatio = this.pixel_ratio[0];
    // const _fontType = 'Courier New, monospace';

    this.domContext.fillStyle = this.foreground_color;

    // Draw title on the top left corner
    this.renderTitle( 0, 0, _width, _height );

    // Draw timestamp on the bottom right corner
    this.renderTimestamp( 0, 0, _width, _height );

    // Draw legend on the right side
    this.renderLegend( 0, 0, _width, _height );

    // Draw focused target information on the top right corner
    this.renderSelectedObjectInfo( 0, 0, _width, _height );

    // Focus mode (hold F) reports into the same corner, below the selection
    this.renderFocusModeInfo( 0, 0, _width, _height );

    // check if capturer is working
    if( this.capturer_recording && this.capturer ){

      if( this.sideCanvasOverlaysMain ){
        const sideHeight = (this.side_width - 1) * this.pixel_ratio[0];

        const sideCanvasTitleSize = this._lineHeight_small;
        this.domContext.fillStyle = "#e2e2e2";
        this.domContext.font = `${ sideCanvasTitleSize }px ${ this._fontType }`;

        this.domContext.fillText(
          this.sideCanvasList.axial._headerText,
          sideCanvasTitleSize, 0 + sideCanvasTitleSize
        );
        this.domContext.fillText(
          this.sideCanvasList.sagittal._headerText,
          sideCanvasTitleSize, sideHeight + sideCanvasTitleSize
        );
        this.domContext.fillText(
          this.sideCanvasList.coronal._headerText,
          sideCanvasTitleSize, sideHeight * 2 + sideCanvasTitleSize
        );
      }

      this.capturer.add();
    }

    // this._draw_video( results, _width, _height );

    // reset render flag
    this._renderFlag = this._renderFlag & 0b110;
    this.needsUpdate = undefined;

  }

  updateCrosshairGroup() {
    // Set crosshair quaternion and positions
    const slicerState = this.get_state("sideCameraTrackMainCamera", "canonical");

    switch( slicerState )
    {
      case "snap-to-electrode":
        let electrode = getThreeBrainInstance( this.object_chosen );
        if( electrode ) {
          if( !electrode.isElectrodePrototype ) {
            // might be localization?
            try {
              if( electrode.object.userData.localization_instance ) {
                const protos = Object.values( this.electrodePrototypes.get( electrode.subject_code ) );
                if( protos.length > 0 ) {
                  electrode = protos[0];
                }
              }
            } catch (e) {}

          }

          if( electrode.isElectrodePrototype && electrode.direction.lengthSq() > 0 ) {

            const cameraNormalized = this._tmpVec3A.copy( this.mainCamera.position ).normalize();
            const dir = this._tmpVec3.copy( cameraNormalized )
              .cross( electrode.direction )
              .cross( electrode.direction )
              .normalize();

            if( dir.lengthSq() > 0.999 ) {
              const crossProd = dir.dot(cameraNormalized);

              const elm4 = this._tmpMat4.identity().elements;
              if( Math.abs( crossProd ) > 0.71 ) { // 45 degrees
                // dir is the normal of the plane
                const z = dir.multiplyScalar( Math.sign( crossProd ) );
                const y = electrode.direction;
                const isYUp = y.dot( this.mainCamera.up ) >= 0;
                const x = this._tmpVec3A.copy( y ).cross( z );
                if( isYUp ) {
                  elm4[0] = x.x; elm4[1] = x.y; elm4[2] = x.z;
                  elm4[4] = y.x; elm4[5] = y.y; elm4[6] = y.z;
                  elm4[8] = z.x; elm4[9] = z.y; elm4[10] = z.z;
                } else {
                  elm4[0] = -x.x; elm4[1] = -x.y; elm4[2] = -x.z;
                  elm4[4] = -y.x; elm4[5] = -y.y; elm4[6] = -y.z;
                  elm4[8] = z.x; elm4[9] = z.y; elm4[10] = z.z;
                }
              } else {
                // dir is the up of the plane
                const z = electrode.direction;
                if( z.dot( cameraNormalized ) < 0 ) {
                  z.multiplyScalar( -1 );
                }
                const x = dir.copy( this.mainCamera.up )
                  .cross( z )
                  .normalize();
                const y = this._tmpVec3A.copy( z ).cross( x );
                elm4[0] = x.x; elm4[1] = x.y; elm4[2] = x.z;
                elm4[4] = y.x; elm4[5] = y.y; elm4[6] = y.z;
                elm4[8] = z.x; elm4[9] = z.y; elm4[10] = z.z;
              }

              this._tmpMat4.decompose(
                this.crosshairGroup.position,
                this.crosshairGroup.quaternion,
                this.crosshairGroup.scale
              );

              this.crosshairGroup.LR.layers.enable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
              this.crosshairGroup.PA.layers.enable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );

              break;
            }
          }
        }
      case "line-of-sight":
        this.crosshairGroup.position.set( 0, 0, 0 );
        this.crosshairGroup.scale.set(1, 1, 1);
        this.crosshairGroup.quaternion.copy( this.mainCamera.quaternion );
        this.crosshairGroup.LR.layers.enable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
        this.crosshairGroup.PA.layers.enable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
        break;
      case "column-row-slice":
        const inst = this.get_state("activeDataCube2Instance");
        if( inst && inst.isDataCube2 ) {
          /*
          // IJK to world
          this._tmpMat4.copy( inst.model2vox )
            .invert().premultiply( inst.object.matrixWorld );
          const elm4 = this._tmpMat4.elements;
          // this.crosshairGroup.position.set( 0, 0, 0 );
          elm4[ 12 ] = 0;
          elm4[ 13 ] = 0;
          elm4[ 14 ] = 0;
          // Also make sure the hand does not change
          if( elm4[0] < 0 ) {
            elm4[0] = -elm4[0];
            elm4[3] = -elm4[3];
            elm4[6] = -elm4[6];
          }
          if( elm4[4] < 0 ) {
            elm4[1] = -elm4[1];
            elm4[4] = -elm4[4];
            elm4[7] = -elm4[7];
          }
          if( elm4[8] < 0 ) {
            elm4[2] = -elm4[2];
            elm4[5] = -elm4[5];
            elm4[8] = -elm4[8];
          }

          this._tmpMat4.decompose(
            this.crosshairGroup.position,
            this.crosshairGroup.quaternion,
            this._tmpVec3
          );
          */

          this.crosshairGroup.position.set(0, 0, 0);
          this.crosshairGroup.quaternion.copy( inst.object.quaternion );
          this.crosshairGroup.LR.layers.enable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
          this.crosshairGroup.PA.layers.enable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );

          break;
        }

      default:
        this.crosshairGroup.position.set( 0, 0, 0 );
        this.crosshairGroup.quaternion.set( 0, 0, 0, 1 );
        this.crosshairGroup.scale.set(1, 1, 1);
        const tkrRAS_Scanner = this.get_state("tkrRAS_Scanner");
        if(tkrRAS_Scanner && typeof tkrRAS_Scanner === "object" && tkrRAS_Scanner.isMatrix4) {
          this.crosshairGroup.applyMatrix4(tkrRAS_Scanner);
        }
        this.crosshairGroup.LR.layers.disable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
        this.crosshairGroup.PA.layers.disable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
    }
    this.crosshairGroup.position.copy( this._crosshairPosition );
    this.crosshairCompass.position.copy( this._crosshairPosition );
    if( this.crosshairCompass.visible ) {
      this.crosshairCompass.update();
    }
  }

  updateTimeRange(){
    let min_t0 = this.get_state( 'time_range_min0' );
    let max_t0 = this.get_state( 'time_range_max0' );
    let min_t = this.get_state( 'time_range_min', 0 );
    let max_t = this.get_state( 'time_range_max', 0 );

    if( min_t0 !== undefined ){
      min_t = Math.min( min_t, min_t0 );
    }

    if( max_t0 !== undefined ){
      max_t = Math.max( max_t, max_t0 );
    }
    this.animParameters.min = min_t;
    this.animParameters.max = max_t;
  }


  renderTitle( x = 10, y = 10, w = 100, h = 100, contextWrapper = undefined ){

    if( typeof this.title !== "string" ) { return; }

    if( !contextWrapper ){
      contextWrapper = this.domContextWrapper;
    }
    const pixelRatio = this.pixel_ratio[0];

    this._fontType = 'Courier New, monospace';

    // this.domContext.fillStyle = this.foreground_color;
    // this.domContext.font = `${ this._fontSize_title }px ${ this._fontType }`;
    contextWrapper.set_font_color( this.foreground_color );
    contextWrapper.set_font( this._fontSize_title, this._fontType );

    if( this.sideCanvasOverlaysMain ) {
      x += this.side_width;
    }
    x += 10; // padding left

    x *= pixelRatio;

    // Add title
    let ii = 0, ss = [];
    ( this.title || '' )
      .split('\\n')
      .forEach( (ss, ii) => {
        contextWrapper.fill_text( ss, x, y + this._lineHeight_title * (ii + 1) );
        // this.domContext.fillText( ss , x , y + this._lineHeight_title * (ii + 1) );
      });

  }

  _draw_ani_old( x = 10, y = 10, w = 100, h = 100  ){

    this._lineHeight_normal = this._lineHeight_normal || Math.round( 25 * this.pixel_ratio[0] );
    this._fontSize_normal = this._fontSize_normal || Math.round( 15 * this.pixel_ratio[0] );

    // Add current time to bottom right corner
    if( this.animParameters.renderTimestamp ) {
      this.domContext.font = `${ this._fontSize_normal }px ${ this._fontType }`;
      this.domContext.fillText(
        // Current clock time
        `${ this.animParameters.time.toFixed(3) } s`,
        // offset
        w - this._fontSize_normal * 8, h - this._lineHeight_normal * 1);
    }
  }

  renderTimestamp( x = 10, y = 10, w = 100, h = 100, contextWrapper = undefined  ){

    if( !this.animParameters.exists ) { return; }

    if( !contextWrapper ){
      contextWrapper = this.domContextWrapper;
    }


    contextWrapper._lineHeight_normal = this._lineHeight_normal;
    contextWrapper._fontSize_normal = this._fontSize_normal;

    // Add current time to bottom right corner
    if( this.animParameters.renderTimestamp ) {
      contextWrapper.set_font( this._fontSize_normal, this._fontType );
      contextWrapper.fill_text(
        // Current clock time
        `${ this.animParameters.time.toFixed(3) } s`,

        // offset
        w - this._fontSize_normal * 8, h - this._lineHeight_normal * 2);
    }
  }

  renderLegend( x = 10, y = 10, w = 100, h = 100, contextWrapper = undefined ){

    const cmap = this.currentColorMap();

    // whether to draw legend
    if( !this.animParameters.renderLegend ) { return; }
    if( !cmap ) { return; }
    if( !cmap.lut.length ) { return; }
    if( !contextWrapper ){
      contextWrapper = this.domContextWrapper;
    }

    // Added: if info text is disabled, then legend should not display
    // correspoding value
    let hideInfoFocused = true;
    let currentValue;
    if( this.animParameters.hasObjectFocused && !this.get_state( 'info_text_disabled' ) ) {
      hideInfoFocused = false;
      currentValue = this.animParameters.objectFocused.currentDataValue;
    }


    const pixelRatio = this.pixel_ratio[0];
    cmap.renderLegend(
      contextWrapper, w, h,
      {
        legendWidth       : 25 * pixelRatio,
        // legendHeightRatio : 0.5,
        offsetTopRatio    : 0.35,
        offsetRight       : 0,
        lineHeight        : this._lineHeight_legend,
        fontSize          : this._fontSize_legend,
        fontType          : this._fontType,
        highlightValue    : currentValue,
        foreground        : this.foreground_color,
        background        : this.background_color
      }
    );
  }

  /**
   * Where the info text starts, and the font metrics it uses. Shared by the
   * selection block and the focus-mode block so the two stay aligned.
   */
  _infoTextLayout( w ) {

    let text_left;
    const infoTextPosition = this.get_state( 'info_text_position' );
    if( infoTextPosition === "left" ) {
      text_left = Math.ceil( this._fontSize_normal * 0.42 * 2 );
    } else if ( infoTextPosition === "right" ) {
      text_left = w - Math.ceil( 60 * this._fontSize_normal * 0.42 );
    } else if ( this.sideCanvasOverlaysMain ) {
      text_left = w - Math.ceil( 60 * this._fontSize_normal * 0.42 );
    } else {
      text_left = Math.ceil( this._fontSize_normal * 0.42 * 2 );
    }

    return {
      left : text_left,
      // Make sure it's not hidden by control panel
      top  : this._lineHeight_normal + this._lineHeight_small + this.pixel_ratio[0] * 10,
    };
  }

  renderSelectedObjectInfo(
    x = 10, y = 10, w = 100, h = 100,
    contextWrapper = undefined ){

    // Add selected object information, or if not showing is set
    if( !this.animParameters.hasObjectFocused || this.get_state( 'info_text_disabled') ){
      // no object selected, discard. Let the focus-mode block start at the top.
      this.__infoTextBottom = this._infoTextLayout( w ).top;
      return;
    }

    if( !contextWrapper ){
      contextWrapper = this.domContextWrapper;
    }
    const objectInfo = this.animParameters.objectFocused;

    const layout = this._infoTextLayout( w );

    contextWrapper.set_font_color( this.foreground_color );
    contextWrapper.set_font( this._fontSize_normal, this._fontType );

    if( !this.__textPosition ) {
      this.__textPosition = new Vector2();
    }
    const textPosition = this.__textPosition;
    textPosition.set( layout.left, layout.top );

    let pos = objectInfo.position;
    const electrodeInstance = objectInfo.instance && objectInfo.instance.isElectrode ? objectInfo.instance : null;

    if( electrodeInstance ){

      // Line 1: object name
      const displayName = electrodeInstance.getInfoText("name");
      contextWrapper.fill_text( displayName, textPosition.x, textPosition.y );

      // Smaller
      contextWrapper.set_font( this._fontSize_small, this._fontType );

      // Line 2: Global position

      textPosition.y += this._lineHeight_small;

      const contactPositions = electrodeInstance.state.contactPositions;
      const postkrRAS = contactPositions.tkrRAS,
            posScanner = contactPositions.scanner,
            pos152 = contactPositions.mni152,
            pos305 = contactPositions.mni305;

      contextWrapper.set_font( this._fontSize_small, this._fontType, false );
      contextWrapper.fill_text(
        `           ScanRAS=${posScanner.x.toFixed(0)},${posScanner.y.toFixed(0)},${posScanner.z.toFixed(0)} tkrRAS=${postkrRAS.x.toFixed(0)},${postkrRAS.y.toFixed(0)},${postkrRAS.z.toFixed(0)}`,
        textPosition.x, textPosition.y
      );
      contextWrapper.fill_text( `Positions: `, textPosition.x , textPosition.y );

      textPosition.y += this._lineHeight_small;
      contextWrapper.fill_text(
        `           MNI152 =${pos152.x.toFixed(0)},${pos152.y.toFixed(0)},${pos152.z.toFixed(0)} MNI305=${pos305.x.toFixed(0)},${pos305.y.toFixed(0)},${pos305.z.toFixed(0)}`,
        textPosition.x, textPosition.y
      );



      /*
      if( pos && (pos.x !== 0 || pos.y !== 0 || pos.z !== 0) ){
        textPosition.y += this._lineHeight_small

        const subjectCode = electrodeInstance.subject_code;
        const subjectData = this.shared_data.get( subjectCode );

        if( subjectData && subjectData.matrices ) {
          this._tmpMat4.copy( subjectData.matrices.Torig ).invert()
            .premultiply( subjectData.matrices.Norig );
          this._tmpVec3.copy( pos ).applyMatrix4( this._tmpMat4 );
          pos = this._tmpVec3
          contextWrapper.set_font( this._fontSize_small, this._fontType, true );
          contextWrapper.fill_text(
            `           ${pos.x.toFixed(0)},${pos.y.toFixed(0)},${pos.z.toFixed(0)}`,
            textPosition.x, textPosition.y
          );
          contextWrapper.set_font( this._fontSize_small, this._fontType, false );
          contextWrapper.fill_text( `ScanRAS: `, textPosition.x , textPosition.y );
        }
      }
      */
    } else {

      // Line 1: object name
      contextWrapper.fill_text( objectInfo.name, textPosition.x, textPosition.y );

      // Smaller
      contextWrapper.set_font( this._fontSize_small, this._fontType );

      // Line 2: Global position

      textPosition.y += this._lineHeight_small;
      contextWrapper.fill_text(
        `tkrRAS:    (${pos.x.toFixed(0)},${pos.y.toFixed(0)},${pos.z.toFixed(0)})`,
        textPosition.x, textPosition.y
      );
    }

    // For electrodes
    if( electrodeInstance ){

      // Line 3: mapping method & surface type
      /*
      text_position[ 1 ] = text_position[ 1 ] + this._lineHeight_small;

      contextWrapper.fill_text.fillText(
        `Surface: ${ _m.surface }, shift vs. MNI305: ${ _m.shift.toFixed(2) }`,
        text_position[ 0 ], text_position[ 1 ]
      );
      */


      // Line 4: Display information
      const displayText = electrodeInstance.getInfoText("display");
      if( displayText ) {
        textPosition.y += this._lineHeight_small;
        contextWrapper.fill_text( displayText, textPosition.x, textPosition.y );
      }

      // Line 5: Threshold information
      const thresholdText = electrodeInstance.getInfoText("threshold");
      if( thresholdText ) {
        textPosition.y += this._lineHeight_small;
        contextWrapper.fill_text( thresholdText, textPosition.x, textPosition.y );
      }

      // Line 6: Additional Display information
      let additionalText = electrodeInstance.getInfoText("additionalDisplay");
      if( typeof additionalText === "string" ) {

        const result = extractLink( additionalText );
        if ( result.hasLink ) {
          this._app.setMessage( result.html );
        } else {
          this._app.setMessage();
          textPosition.y += this._lineHeight_small;
          contextWrapper.fill_text( additionalText, textPosition.x, textPosition.y );
        }
      }
    }

    // Line last: customized message
    textPosition.y += this._lineHeight_small;

    contextWrapper.fill_text(
      objectInfo.customInfo || '',
      textPosition.x, textPosition.y
    );

    this.__infoTextBottom = textPosition.y;
  }

  /**
   * Focus-mode (hold F) report, drawn below the selection block.
   *
   * Each instance formats its own lines through `getInfoText( key, hit )` --
   * the protocol electrodes already use -- and any key that returns undefined is
   * skipped, so types contribute only the lines they can answer.
   */
  renderFocusModeInfo(
    x = 10, y = 10, w = 100, h = 100,
    contextWrapper = undefined ){

    if( !this.hasFocusModeTarget || this.get_state( 'info_text_disabled' ) ) { return; }

    const target = this.focusModeTarget;
    const inst = target ? target.instance : undefined;
    if( !inst || typeof inst.getInfoText !== "function" ) { return; }

    if( !contextWrapper ){
      contextWrapper = this.domContextWrapper;
    }

    const layout = this._infoTextLayout( w );
    let top = this.__infoTextBottom;
    if( typeof top !== "number" || top < layout.top ) { top = layout.top; }
    // a blank line between the selection block and this one
    top += this._lineHeight_small * 1.5;

    contextWrapper.set_font_color( this.foreground_color );
    contextWrapper.set_font( this._fontSize_normal, this._fontType );

    const name = inst.getInfoText( "name", target );
    if( !name ) { return; }

    let lineY = top;
    contextWrapper.fill_text( name, layout.left, lineY );

    contextWrapper.set_font( this._fontSize_small, this._fontType );

    for( let ii = 0; ii < FOCUS_MODE_INFO_KEYS.length; ii++ ) {
      const key = FOCUS_MODE_INFO_KEYS[ ii ];
      if( key === "name" ) { continue; }

      const line = key === "position"
        ? this._focusModePositionText()
        : inst.getInfoText( key, target );

      if( !line ) { continue; }
      lineY += this._lineHeight_small;
      contextWrapper.fill_text( line, layout.left, lineY );
    }
  }

  _focusModePositionText() {
    const target = this.focusModeTarget;
    if( !target ) { return; }

    const tkr = target.point;
    const scan = this.focusModeScannerPosition();

    let text = `ScanRAS:   `;
    if( scan ) {
      text += `(${ scan.x.toFixed(0) }, ${ scan.y.toFixed(0) }, ${ scan.z.toFixed(0) })`;
    } else {
      text += `n/a`;
    }
    text += `    tkrRAS: (${ tkr.x.toFixed(0) }, ${ tkr.y.toFixed(0) }, ${ tkr.z.toFixed(0) })`;
    return text;
  }

  _draw_video( results, w, h, contextWrapper ){
    if( !this.video_canvas._enabled || this.video_canvas._mode === 'hidden' ){ return; }
    // set video time
    const video_time = results.last_time - this.video_canvas._time_start;

    if(
      this.video_canvas.ended || video_time <= 0 ||
      video_time > Math.min( this.video_canvas._duration, this.video_canvas.duration )
    ){
      this.pause_video( 0 );
      return;
    }

    if( this._renderFlag >= 2 ){
      this.start_video( results.speed || 1, video_time );
    } else {
      // static, set timer
      this.pause_video( video_time );
    }

    const video_height = this.video_canvas.height,
          video_width = video_height * this.video_canvas._asp_ratio;
    if( contextWrapper ){
      contextWrapper.draw_video(
        this.video_canvas, 0, h - video_height,
        video_width, video_height
      );
    } else {
      this.domContextWrapper.draw_video(
        this.video_canvas, 0, h - video_height,
        video_width, video_height
      );
    }


  }


  /*---- Subjects, electrodes, surfaces, slices ----------------------------*/
  init_subject( subject_code ){
    if( !subject_code ){ return; }
    if( ! this.subject_codes.includes( subject_code ) ){
      this.subject_codes.push( subject_code );
      this.electrodes.set( subject_code, {});
      this.electrodePrototypes.set( subject_code, {});
      this.slices.set( subject_code, {} );
      this.ct_scan.set( subject_code, {} );
      this.surfaces.set(subject_code, {} );
      this.atlases.set( subject_code, {} );
      this.tracts.set( subject_code, {} );

      // get subject transforms
      const subjectData = this.shared_data.get(subject_code)
      const subjectMatrices = subjectData.matrices;
      const scan2tkr = new Matrix4()
        .copy( subjectMatrices.Norig )
        .invert()
        .premultiply( subjectMatrices.Torig );
      const scan2tkrElement = scan2tkr.elements;


      // These groups back the drag & drop handlers. R-declared objects may
      // already have created a group under the same name (for example a
      // streamline circuit literally named `Custom`), and `_addBasicGroup`
      // replaces whatever `this.group` holds, discarding the `group_data` that
      // points at the cached files. Only fill in what is missing, which also
      // means the hard-coded transform below is a fallback: when R defines the
      // group, R's `trans_mat` wins.
      const addGroupIfMissing = ( g ) => {
        if( this.group.has( g.name ) ) { return; }
        this._addBasicGroup( g );
      };

      addGroupIfMissing({
        cache_name: `${ subject_code }/mri`,
        cached_items: [],
        disable_trans_mat: false,
        group_data: {},
        layer: 0,
        name: `Atlas - Custom (${ subject_code })`,
        parent_group: null,
        position: [0, 0, 0],
        subject_code: subject_code,
        trans_mat: null,
      });

      addGroupIfMissing({
        cache_name: `${ subject_code }/surf`,
        cached_items: [],
        disable_trans_mat: false,
        group_data: {},
        layer: 0,
        name: `Surface - Custom (${ subject_code })`,
        parent_group: null,
        position: [0, 0, 0],
        subject_code: subject_code,
        trans_mat: null,
      });

      addGroupIfMissing({
        cache_name: `${ subject_code }/track`,
        cached_items: [],
        disable_trans_mat: false,
        group_data: {},
        layer: 0,
        name: `Streamline - Custom (${ subject_code })`,
        parent_group: null,
        position: [0, 0, 0],
        subject_code: subject_code,
        trans_mat: [
          scan2tkrElement[0], scan2tkrElement[4], scan2tkrElement[8], scan2tkrElement[12],
          scan2tkrElement[1], scan2tkrElement[5], scan2tkrElement[9], scan2tkrElement[13],
          scan2tkrElement[2], scan2tkrElement[6], scan2tkrElement[10], scan2tkrElement[14],
          scan2tkrElement[3], scan2tkrElement[7], scan2tkrElement[11], scan2tkrElement[15]
        ],
      });

      // group_data: Object { template_subject: "cvs_avg35_inMNI152", surface_type: "pial", subject_code: "mni152_c", ... }
    }
  }

  getAllSurfaceTypes(){
    const corticalSurfaces = { 'pial' : 1 }; // always put pials to the first one
    const subCorticals = {};

    this.threebrain_instances.forEach((inst, name) => {
      if( inst.isFreeMesh ) {
        if( inst.isSubcortical ) {
          subCorticals[ inst.surface_type ] = 1;
        } else {
          corticalSurfaces[ inst.surface_type ] = 1;
        }
      }
    });

    return({
      cortical: Object.keys( corticalSurfaces ),
      subcortical: Object.keys( subCorticals )
    });
  }

  get_atlas_types(){
    const current_subject = this.get_state('target_subject') || "";
    let atlases = this.atlases.get( current_subject );
    if( !atlases ) {
      return([]);
    }
    atlases = Object.keys( atlases );
    const re = atlases.map((v) => {
      const m = CONSTANTS.REGEXP_ATLAS.exec( v );
      if( m && m.length >= 2 ){
        return( m[1] );
      }
      return( null );
    }).filter((v) => {
      return( typeof(v) === 'string' );
    })


    return( asArray( re ) );
  }

  get_ct_types(){
    const re = {};

    this.ct_scan.forEach( (vol, s) => {
      let volume_names = Object.keys( vol ),
          //  T1 (YAB)
          res = new RegExp('^(.*) \\(' + s + '\\)$').exec(g);
          // res = CONSTANTS.REGEXP_VOLUME.exec(g);

      if( res && res.length === 2 ){
        re[ res[1] ] = 1;
      }
    });
    return( Object.keys( re ) );
  }


  switch_subject( target_subject = '/', args = {}){

    if( this.subject_codes.length === 0 ){
      return( null );
    }

    const state = this.state_data;

    // not actually switch subjects, only reset some options
    if( !this.subject_codes.includes( target_subject ) ){

      // get current subject
      target_subject = state.get('target_subject');


      // no subject initiated, use template if multiple subjects
      if( !target_subject || !this.subject_codes.includes( target_subject ) ){
        // This happends when subjects are just loaded
        if( this.shared_data.get(".multiple_subjects") ){
          target_subject = this.shared_data.get(".template_subjects");
        }
      }

      // error-proof
      if( !target_subject || !this.subject_codes.includes( target_subject ) ){
        target_subject = this.subject_codes[0];
      }

    }
    let subject_changed = state.get('target_subject') !== target_subject;
    state.set( 'target_subject', target_subject );

    if( subject_changed ) {
      state.set("surfaceUseMorph", false);
    }

    let surface_type = args.surface_type || state.get( 'surface_type' ) || 'pial';
    let atlas_type = args.atlas_type || state.get( 'atlas_type' ) || 'none';
    let material_type_left = args.material_type_left || state.get( 'material_type_left' ) || 'normal';
    let material_type_right = args.material_type_right || state.get( 'material_type_right' ) || 'normal';
    let slice_type = args.slice_type || state.get( 'slice_type' ) || 'T1';
    let ct_type = args.ct_type || state.get( 'ct_type' ) || 'ct.aligned.t1';
    let ct_threshold = args.ct_threshold || state.get( 'ct_threshold' ) || 0.8;

    let map_template = state.get( 'map_template' ) || false;

    if( args.map_template !== undefined ){
      map_template = args.map_template;
    }
    let map_type_surface = args.map_type_surface || state.get( 'map_type_surface' ) || 'sphere.reg';
    let map_type_volume = args.map_type_volume || state.get( 'map_type_volume' ) || 'mni305';
    let map_surface_target = args.map_surface_target || state.get( 'map_surface_target' ) || 'auto';
    let surface_opacity_left = args.surface_opacity_left || state.get( 'surface_opacity_left' ) || 1;
    let surface_opacity_right = args.surface_opacity_right || state.get( 'surface_opacity_right' ) || 1;

    let activeSlices = state.get("activeSliceInstance");
    const shownSlices = [], hiddenSlices = [];
    if( activeSlices && activeSlices.isDataCube ) {
      if( activeSlices.coronalActive ) {
        shownSlices.push( "coronal" );
      } else {
        hiddenSlices.push( "coronal" );
      }
      if( activeSlices.sagittalActive ) {
        shownSlices.push( "sagittal" );
      } else {
        hiddenSlices.push( "sagittal" );
      }
      if( activeSlices.axialActive ) {
        shownSlices.push( "axial" );
      } else {
        hiddenSlices.push( "axial" );
      }
    }

    // TODO: add checks
    const subject_data  = this.shared_data.get( target_subject );

    // tkRAS should be tkrRAS, TODO: fix this typo
    const tkrRAS_MNI305 = subject_data.matrices.tkrRAS_MNI305;
    const tkrRAS_Scanner = subject_data.matrices.tkrRAS_Scanner;
    const MNI305_tkRAS = subject_data.matrices.MNI305_tkrRAS;

    let scannerCenter = subject_data.scanner_center;
    if( !Array.isArray( scannerCenter ) || scannerCenter.length != 3) {
      scannerCenter = [0, 0, 0];
      subject_data.scanner_center = scannerCenter;
    }

    this.switch_slices( target_subject, slice_type );
    this.switch_ct( target_subject, ct_type, ct_threshold );
    this.switch_atlas( target_subject, atlas_type );
    /*
    this.switch_surface( target_subject, surface_type,
                          [surface_opacity_left, surface_opacity_right],
                          [material_type_left, material_type_right] );
                          */

    // reset overlay
    activeSlices = state.get("activeSliceInstance");
    if( activeSlices && activeSlices.isDataCube ) {
      activeSlices.showSlices( shownSlices );
      activeSlices.hideSlices( hiddenSlices );
    }

    state.set( 'surface_type', surface_type );
    state.set( 'atlas_type', atlas_type );
    state.set( 'material_type_left', material_type_left );
    state.set( 'material_type_right', material_type_right );
    state.set( 'slice_type', slice_type );
    state.set( 'ct_type', ct_type );
    state.set( 'ct_threshold', ct_threshold );
    state.set( 'map_template', map_template );
    state.set( 'map_type_surface', map_type_surface );
    state.set( 'map_type_volume', map_type_volume );
    state.set( 'surface_opacity_left', surface_opacity_left );
    state.set( 'surface_opacity_right', surface_opacity_right );
    state.set( 'tkrRAS_MNI305', tkrRAS_MNI305 );
    state.set( 'tkrRAS_Scanner', tkrRAS_Scanner );

    if( map_template ){
      this.map_electrodes( target_subject, map_type_surface, map_type_volume, map_surface_target );
    }else{
      this.map_electrodes( target_subject, 'reset', 'reset', map_surface_target );
    }

    // reset origin to AC
    // this.origin.position.copy( anterior_commissure );

    // Re-calculate controls center so that rotation center is the center of mesh bounding box
    const pialSurfaceGroup = this.group.get(`Surface - pial (${target_subject})`);
    if( pialSurfaceGroup && pialSurfaceGroup.isObject3D ) {
      this.bounding_box.setFromObject( pialSurfaceGroup );
      this.bounding_box.geometry.computeBoundingBox();
      const _b = this.bounding_box.geometry.boundingBox;
      const newControlCenter = _b.min.clone()
        .add( _b.max ).multiplyScalar( 0.5 );
      newControlCenter.remember = true;
      this.trackball.lookAt( newControlCenter );
    } else {
      this.trackball.lookAt({
        x : scannerCenter[0],
        y : scannerCenter[1],
        z : scannerCenter[2],
        remember : true
      });
    }
    this.trackball.update();

    this.dispatch( _subjectStateChangedEvent );

    this.needsUpdate = true;

  }


  /*
  switch_surface( target_subject, surface_type = 'pial', opacity = [1, 1], material_type = ['normal', 'normal'] ){
    // this.surfaces[ subject_code ][ g.name ] = m;
    // Naming - Surface         Standard 141 Right Hemisphere - pial (YAB)
    // or FreeSurfer Right Hemisphere - pial (YAB)
    this.surfaces.forEach( (sf, subject_code) => {
      for( let surface_name in sf ){
        const m = sf[ surface_name ];
        // m.visible = false;
        set_visibility( m, false );
        if( subject_code === target_subject ){

          if(
            surface_name === `Standard 141 Left Hemisphere - ${surface_type} (${target_subject})` ||
            surface_name === `FreeSurfer Left Hemisphere - ${surface_type} (${target_subject})`
          ){
            set_display_mode( m, material_type[0] );
            set_visibility( m, material_type[0] !== 'hidden' );
            m.material.wireframe = ( material_type[0] === 'wireframe' );
            m.material.opacity = opacity[0];
            // m.material.transparent = opacity[0] < 0.99;
          }else if(
            surface_name === `Standard 141 Right Hemisphere - ${surface_type} (${target_subject})` ||
            surface_name === `FreeSurfer Right Hemisphere - ${surface_type} (${target_subject})`
          ){
            set_display_mode( m, material_type[1] );
            set_visibility( m, material_type[1] !== 'hidden' );
            m.material.wireframe = ( material_type[1] === 'wireframe' );
            m.material.opacity = opacity[1];
            // m.material.transparent = opacity[1] < 0.99;
          }

        }
      }
    });
    this.start_animation( 0 );
  }
  */

  switch_slices( target_subject, slice_type = 'T1' ){

    const oldActiveSlices = this.get_state("activeSliceInstance")
    let newActiveSlices;
    //this.ssss
    this.slices.forEach( (vol, subject_code) => {
      for( let volume_name in vol ){
        const m = vol[ volume_name ];
        if( subject_code === target_subject && volume_name === `${slice_type} (${subject_code})`){
          set_visibility( m[0].parent, true );
          newActiveSlices = m[0].userData.instance;
        }else{
          // m[0].parent.visible = false;
          set_visibility( m[0].parent, false );
        }
      }
    });

    if( newActiveSlices !== oldActiveSlices ) {
      this.set_state( "activeSliceInstance", newActiveSlices );
    }

    this.needsUpdate = true;
  }

  // used to switch atlas, but can also switch other datacube2
  switch_atlas( target_subject, atlas_type ){
    /*if( subject_changed ) {
      let atlas_types = asArray( this.atlases.get(target_subject) );

    }*/

    const oldDataCube2 = this.get_state( "activeDataCube2Instance" );
    let newDataCube2;

    this.atlases.forEach( (al, subject_code) => {
      for( let atlas_name in al ){
        const m = al[ atlas_name ];
        if( subject_code === target_subject && atlas_name === `Atlas - ${atlas_type} (${subject_code})`){
          // m.visible = true;
          set_visibility( m, true );
          newDataCube2 = m.userData.instance;
        }else{
          // m.visible = false;
          set_visibility( m, false );
        }
      }
    });

    if( oldDataCube2 !== newDataCube2 ) {
      this.debugVerbose(`Setting volume data cube: ${atlas_type} (${target_subject})`);
      this.set_state( "activeDataCube2Instance", newDataCube2 );
      // Free GPU resource
      if( oldDataCube2 && oldDataCube2.isThreeBrainObject ) {
        oldDataCube2.disposeGPU();
      }
    }
  }

  switch_ct( target_subject, ct_type = 'ct.aligned.t1', ct_threshold = 0.8 ){

    this.ct_scan.forEach( (vol, subject_code) => {
      for( let ct_name in vol ){
        const m = vol[ ct_name ];
        if( subject_code === target_subject && ct_name === `${ct_type} (${subject_code})`){
          // m.parent.visible = this._show_ct;
          set_visibility( m.parent, this._show_ct );
          m.material.uniforms.u_renderthreshold.value = ct_threshold;
        }else{
          // m.parent.visible = false;
          set_visibility( m.parent, false );
        }
      }
    });

    this.needsUpdate = true;
  }

  // get matrices
  getTransforms( subjectCode ) {
    const scode = typeof subjectCode === "string" ? subjectCode : this.get_state("target_subject", "/");
    const subjectData = this.shared_data.get( scode );
    if(
      !subjectData || typeof subjectData !== "object" ||
      typeof subjectData.matrices !== "object"
    ) {
      throw `Cannot obtain transform matrices from subject: ${scode}`;
    }
    return( subjectData.matrices );
  }

  getSurfaceSummary( subjectCode, surfaceType ) {
    const scode = typeof subjectCode === "string" ? subjectCode : this.get_state("target_subject", "/");
    const subjectData = this.shared_data.get( scode );
    if(
      !subjectData || typeof subjectData !== "object" ||
      typeof subjectData.matrices !== "object"
    ) {
      throw `Cannot obtain surface summary from subject [${scode}] and surface [${surfaceType}]`;
    }

    const lhSummary = subjectData.surfaceSummary[ `lh.${ surfaceType }` ];
    if( !lhSummary ) {
      throw `Cannot obtain left hemisphere surface summary from subject [${scode}, ${surfaceType}]`;
    }

    const rhSummary = subjectData.surfaceSummary[ `rh.${ surfaceType }` ];
    if( !rhSummary ) {
      throw `Cannot obtain right hemisphere surface summary from subject [${scode}, ${surfaceType}]`;
    }

    return {
      "left" : lhSummary,
      "right" : rhSummary,
    };
  }

  getSurfaces( subjectCode, surfaceType ) {
    const scode = typeof subjectCode === "string" ? subjectCode : this.get_state("target_subject", "/");
    const summary = this.getSurfaceSummary(scode, surfaceType);
    const surfaceList = this.surfaces.get(scode);
    return {
      "left" : surfaceList[ summary.left.name ],
      "right" : surfaceList[ summary.right.name ],
    };
  }

  // Map electrodes
  map_electrodes( targetSubject, surface = 'sphere.reg', volume = 'mni305', surfaceType = undefined ){

    /* debug code
    target_subject = 'N27';surface = 'std.141';volume = 'mni305';origin_subject='YAB';
    pos_targ = new Vector3(),
          pos_orig = new Vector3(),
          mat1 = new Matrix4(),
          mat2 = new Matrix4();
    el = canvas.electrodes.get(origin_subject)["YAB, 29 - aTMP6"];
    g = el.userData.construct_params,
              is_surf = g.is_surface_electrode,
              vert_num = g.vertex_number,
              surf_type = g.surface_type,
              mni305 = g.MNI305_position,
              origin_position = g.position,
              target_group = canvas.group.get( `Surface - ${surf_type} (${target_subject})` ),
              hide_electrode = origin_position[0] === 0 && origin_position[1] === 0 && origin_position[2] === 0;
              pos_orig.fromArray( origin_position );
mapped = false,
            side = (typeof g.hemisphere === 'string' && g.hemisphere.length > 0) ? (g.hemisphere.charAt(0).toUpperCase() + g.hemisphere.slice(1)) : '';
    */

    this.dispatch( {
      type : "viewerApp.electrodes.mapToTemplate",
      data : {
        subject : targetSubject,
        surface : surface,
        surfaceType: surfaceType,
        volume  : volume
      },
      immediate : true
    });

    // also update singletons TODO: add event listeners
    const line_segs = this.singletons.get(
      CONSTANTS.SINGLETONS["line-segments"]
    );
    if( line_segs ) {
      line_segs.update_segments();
    }

    this.needsUpdate = true;
  }


  // export electrodes
  electrodes_info(includePrototypes = false, args={}){

    const res = [];

    this.electrodes.forEach( ( collection , subject_code ) => {
      const _regexp = new RegExp(`^${subject_code}, ([0-9]+) \\- (.*)$`),
            // _regexp = CONSTANTS.REGEXP_ELECTRODE,
            subject_data  = this.shared_data.get( subject_code ),
            tkrRAS_Scanner = subject_data.matrices.tkrRAS_Scanner,
            xfm = subject_data.matrices.xfm,
            pos = new Vector3();
      let parsed, e, g, inst;
      const label_list = {};

      for( let k in collection ){
        parsed = _regexp.exec( k );
        // just incase
        if( parsed && parsed.length === 3 ){

          e = collection[ k ];
          const inst = e.userData.instance;

          if( includePrototypes || typeof inst.protoName !== "string" ) {
            const row = inst.getSummary( args );

            if( row && typeof row ==="object" ) {
              res.push( row );
            }
          }
        }

      }

    });

    return( res );
  }

  download_electrodes( format = 'json' ){
    const res = this.electrodes_info();

    if( res.length == 0 ){
      alert("No electrode found!");
      return;
    }

    if( format === 'json' ){
      download(
        JSON.stringify(res) ,
        'electrodes.json',
        'application/json'
      );
    }else if( format === 'csv' ){
      json2csv(res, (err, csv) => {
        download( csv , 'electrodes.csv', 'plan/csv');
      });
    }

  }

  // export scene
  cloneForExporter () {

    const container = new Object3D();

    // For light types that have a direction (directional and spot lights), the
    // light's direction is defined as the 3-vector (0.0, 0.0, -1.0) and the
    // rotation of the node orients the light accordingly.
    const m44 = new Matrix4();
    const light = new DirectionalLight( CONSTANTS.LIGHTS.DIRECTIONAL.COLOR , 0.7 );
    light.position.copy( CONSTANTS.VEC_ANAT_I );
    light.applyMatrix4( m44.set( 1,0,0,0, 0,1,0,0, 0,0,200,0, 0,0,0,1 ) );
    container.add( light );

    const lightIS = light.clone();
    lightIS.applyMatrix4( m44.set( 1,0,0,0, 0,-1,0,0, 0,0,-200,0, 0,0,0,1 ) );
    container.add( lightIS );

    const lightRL = light.clone();
    lightRL.applyMatrix4( m44.set( 0,0,200,0, 0,-1,0,0, 1,0,0,0, 0,0,0,1 ) );
    container.add( lightRL );

    const lightLR = light.clone();
    lightLR.applyMatrix4( m44.set( 0,0,-200,0, 0,1,0,0, 1,0,0,0, 0,0,0,1 ) );
    container.add( lightLR );

    const lightAP = light.clone();
    lightAP.applyMatrix4( m44.set( 0,1,0,0, 0,0,200,0, 1,0,0,0, 0,0,0,1 ) );
    container.add( lightAP );

    const lightPA = light.clone();
    lightPA.applyMatrix4( m44.set( 0,-1,0,0, 0,0,-200,0, 1,0,0,0, 0,0,0,1 ) );
    container.add( lightPA );

    // export this subject
    this.threebrain_instances.forEach(inst => {
      try {
        const object = inst.cloneForExporter({
          'target' : CONSTANTS.RENDER_CANVAS.main,
        });
        if( object ) {
          container.add( object );
        }
      } catch (e) {
        console.warn( e );
      }
    });

    m44.set( -1,0,0,0, 0,0,1,0, 0,1,0,0, 0,0,0,1 );
    container.applyMatrix4( m44 );

    const scene = new Scene();
    scene.add( container );

    return scene;

  }

  // ------------------------------ Drivers -----------------------------------
  setBackground({ color } = {}) {
    if( color === undefined || color === null ) { return; }

    const c = asColor( color , new Color() );
    const backgroundLuma = colorLuma( c );
    this.background_color = `#${ c.getHexString() }`;

    invertColor( c );
    this.foreground_color = `#${ c.getHexString() }`;

    // set scenes
    if( this.background_color === "#ffffff" || this.background_color === "#FFFFFF" ) {
      // transparent; must be `null`, as `WebGPURenderer` fails on `undefined`
      this.scene.background = null;
    } else {
      this.scene.background = this._backgroundObject.set( this.background_color );
    }

    // Set renderer background to be v
    this.mainRendererInterface.setClearColor( this.background_color, 0.0 );
    this.$el.style.backgroundColor = this.background_color;
    // for the CSS that has to stand out from the background (the 3D view's
    // frame in a tiled layout)
    this.$el.style.setProperty( '--threebrain-foreground', `${this.foreground_color}20` );

    if( backgroundLuma < 0.4 ) {
      this.$el.classList.add( 'dark-viewer' );
    } else {
      this.$el.classList.remove( 'dark-viewer' );
    }

    this.compass.setRulerColor( this.foreground_color );

    /*
    try {
      this.sideCanvasList.coronal.setBackground( this.background_color );
      this.sideCanvasList.axial.setBackground( this.background_color );
      this.sideCanvasList.sagittal.setBackground( this.background_color );
    } catch (e) {}
     */

    this.dispatch( _setBackground );


    // force re-render
    this.needsUpdate = true;
  }
  resetCanvas() {
    // Center camera first.
    this.handle_resize( undefined, undefined, false, true );
		this.trackball.reset();
		this.mainCamera.reset();
    this.trackball.enabled = true;

    this.needsUpdate = true;
  }

  getSideCanvasCrosshair( x, { coordSys = "" } = {} ) {

    if( !x.isVector3 ){
      throw('`x` must be a Vector3 instance');
    }

    // `x` is tkrRAS
    x.copy( this._crosshairPosition );

    let transforms = [];

    switch( coordSys ) {

      case "MNI305":
        // get MNI305
        transforms.push( this.get_state('tkrRAS_MNI305') );
        break;
      case "MNI152":
        transforms.push( this.get_state('tkrRAS_MNI305') );
        transforms.push( CONSTANTS.MNI305_to_MNI152 );
        break;
      case "Scanner":
        transforms.push( this.get_state('tkrRAS_Scanner') );
        break;
      default:
        break;
    };

    for(let i = 0; i < transforms.length; i++) {
      const transform = transforms[ i ];
      if( !transform || !transform.isMatrix4 ) {
        x.set(NaN, NaN, NaN);
        break;
      }
      x.applyMatrix4(transform);
    }

    return x;
  }


}



export { ViewerCanvas };



