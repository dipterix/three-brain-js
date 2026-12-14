import { CONSTANTS } from '../core/constants.js';
import { VIEW_LAYOUTS } from '../core/ViewLayout.js';
import { Vector3, Matrix4 } from 'three';

// 6. toggle side panel
// 7. reset side panel position
// 8. coronal, axial, sagittal position (depth)
// 9. Electrode visibility in side canvas

function registerPresetSliceOverlay( ViewerControlCenter ){

  ViewerControlCenter.prototype.addPreset_enableSidePanel = function(){
    const folderName = CONSTANTS.FOLDERS[ 'toggle-side-panels' ];
    const initialDisplay = this.settings.side_display || false;

    const sidePanelCtrl = this.gui.addController(
      'Show Panels', true, { folderName: folderName })
      .onChange((v) => {
        if( v ){
          this.canvas.enableSideCanvas();
        }else{
          this.canvas.disableSideCanvas();
        }
        // a tiled layout collapses to the 3D view alone, and comes back
        this.app.resize();
        // this.fire_change({ 'side_display' : v });
        this.broadcast();
        this.canvas.needsUpdate = true;
      })
      .setValue( initialDisplay );

    const viewLayoutCtrl = this.gui.addController(
      "View Layout", "3dview", {
        args: VIEW_LAYOUTS, folderName: folderName
      })
      .onChange((v) => {
        if( typeof v !== "string" ) { return; }
        this.app.setViewMode( v );
        // a tiled layout needs the panels it tiles
        if( v !== "3dview" && !sidePanelCtrl.getValue() ) {
          sidePanelCtrl.setValue( true );
        }
        this.broadcast();
      })
      .setValue( "3dview" );

    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_VIEW_LAYOUT,
      shiftKey  : false,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_VIEW_LAYOUT,
        name    : "View Layout",
        folderName : folderName,
        description : [
          "Switch the layout:",
          "  - '3dview': the 3D view alone",
          "  - '2x2 (ITKSnap style)': the 3D view and the three slices",
        ].join("\n"),
      },
      callback  : () => {
        let idx = VIEW_LAYOUTS.indexOf( viewLayoutCtrl.getValue() ) === 0 ? 1 : 0;
        viewLayoutCtrl.setValue( VIEW_LAYOUTS[ idx ] );
      }
    });

    this.bindKeyboard({
      codes     : CONSTANTS.KEY_SIDE_PANEL,
      shiftKey  : false,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_SIDE_PANEL,
        name    : 'Show Panels',
        folderName : folderName,
        description : "Show or hide the slice panels.",
      },
      callback  : ( event ) => {
        const oldval = sidePanelCtrl.getValue();
        sidePanelCtrl.setValue( !oldval );
      }
    });

    this.gui.addController(
      'Slice Brightness', 0.0, {
        folderName: folderName,
        tooltip : { description : "Brightness of the MRI slices." },
      })
      .min(-1).max(1).step(0.01)
      .onChange((v) => {
        this.canvas.set_state("sliceBrightness", v);
        this.broadcast();
        this.canvas.needsUpdate = true;
      })

    this.gui.addController(
      'Slice Contrast', 0.0, {
        folderName: folderName,
        tooltip : { description : "Contrast of the MRI slices." },
      })
      .min(-1).max(1).step(0.01)
      .onChange((v) => {
        this.canvas.set_state("sliceContrast", v);
        this.broadcast();
        this.canvas.needsUpdate = true;
      })

    this.gui.addController(
      'Slice Mask', 0.0, {
        folderName: folderName,
        tooltip : {
          description : "Make the dark parts of the slices see-through: the higher, the more is " +
            "hidden.",
        },
      })
      .min(0).max(1).step(0.005)
      .onChange((v) => {
        this.canvas.set_state("sliceMaskThrehsold", v);
        this.broadcast();
        this.canvas.needsUpdate = true;
      })


    const sliceModeOptions = ["canonical", "line-of-sight", "snap-to-electrode", "column-row-slice"];

    const controllerSliceMode = this.gui
      .addController( 'Slice Mode', "canonical", {
        args: sliceModeOptions, folderName: folderName
      })
      .onChange((v) => {
        if( typeof v !== "string" ) { return; }

        let compassVisible = this.gui.getController( "Display Coordinates" ).getValue();

        switch ( v ) {
          case "line-of-sight":
            this.canvas.set_state("sideCameraTrackMainCamera", "line-of-sight");
            break;
          case "snap-to-electrode":
            this.canvas.set_state("sideCameraTrackMainCamera", "snap-to-electrode");
            break;
          case "active-voxel": // compatible
          case "column-row-slice":
            this.canvas.set_state("sideCameraTrackMainCamera", "column-row-slice");
            break;
          default:
            this.canvas.set_state("sideCameraTrackMainCamera", "canonical");
            compassVisible = false;
        }
        this.canvas.crosshairCompass.visible = compassVisible;
        this.canvas.needsUpdate = true;
        this.broadcast();
      })
      .setValue( "canonical" );

    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_SLICE_MODE,
      shiftKey  : false,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_SLICE_MODE,
        name    : 'Slice Mode',
        folderName : folderName,
        description : [
          "Change how the slices are oriented:",
          "  - 'canonical': along the anatomical axes",
          "  - 'line-of-sight': facing you",
          "  - 'snap-to-electrode': along the selected electrode",
          "  - 'column-row-slice': along the image grid of the volume",
        ].join("\n"),
      },
      callback  : ( event ) => {
        let selectedIndex = ( sliceModeOptions.indexOf( controllerSliceMode.getValue() ) + 1) % sliceModeOptions.length;
        if( selectedIndex >= 0 ){
          controllerSliceMode.setValue( sliceModeOptions[ selectedIndex ] );
        }
      }
    });

    this.gui
      .addController(
        'Radiographic View', false,
        {
          folderName: folderName,
          tooltip : {
            description : "Show the slice panels in radiological convention: the patient's right " +
              "on the screen's left.",
          },
        })
      .onChange(v => {
        const radiographic = v === true ? true : false
        this.canvas.set_state("sideCameraRadiographic", radiographic);
        this.canvas.needsUpdate = true;
        this.broadcast();
      });
    this.canvas.set_state("sideCameraRadiographic", false);


    const controllerCrosshairGap = this.gui
      .addController( 'Crosshair Gap', 0.0, { folderName: folderName })
      .min(0).max(50).step(1)
      .onChange(v => {
        if ( typeof v === "number" && v >= 0 && v < 100 ) {
          if( v >= 49 ) {
            v = 600;
          }
          this.canvas.setCrosshairGap( v );
          this.broadcast();
        }
      });

    // `g`/`G` step to the next wider/narrower preset gap, starting over past
    // either end; a gap between presets steps to the nearest one that way
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_CROSSHAIR_GAP,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_CROSSHAIR_GAP,
        name    : 'Crosshair Gap',
        folderName : folderName,
        description : "Leave a gap in the middle of the crosshair so it does not cover the spot; " +
          "the largest value hides the crosshair. Widen (g) or narrow (G) it step by step, " +
          "starting over past either end.",
      },
      callback  : ( event ) => {
        const presets = CONSTANTS.CROSSHAIR_GAP_PRESETS;
        const gap = controllerCrosshairGap.getValue();
        let next;
        if( event.shiftKey ) {
          next = presets.filter( p => p < gap ).pop() ?? presets[ presets.length - 1 ];
        } else {
          next = presets.find( p => p > gap ) ?? presets[ 0 ];
        }
        controllerCrosshairGap.setValue( next );
      }
    });
  };

  ViewerControlCenter.prototype.addPreset_resetSidePanel = function(){
    const folderName = CONSTANTS.FOLDERS[ 'reset-side-panels' ],
          sideCameraZoom = this.settings.side_canvas_zoom,
          sidePanelWidth = this.settings.side_canvas_width,
          sidePanelOffset = this.settings.side_canvas_shift;
    this.canvas._sideCanvasCSSWidth = sidePanelWidth;
    const resetSidePanels = () => {
      this.canvas.resetSideCanvas( sideCameraZoom, sidePanelWidth, sidePanelOffset );
    };
    const resetController = this.gui.addController(
      'Reset Slice Canvas', resetSidePanels, {
        folderName: folderName,
        tooltip : {
          description : "Put the slice panels back to their starting size, position and zoom.",
        },
      });

    // reset first
    resetSidePanels();
  }

  ViewerControlCenter.prototype.showSlices = function( slices, show = true ) {
    const activeSlice = this.canvas.get_state( "activeSliceInstance" );
    if( !activeSlice || !activeSlice.isDataCube ) { return; }
    if( show ) {
      activeSlice.showSlices( slices );
    } else {
      activeSlice.hideSlices( slices );
    }
  }
  ViewerControlCenter.prototype.addPreset_sideSlices = function(){
    const folderName = CONSTANTS.FOLDERS[ 'side-three-planes' ];

    // TODO set initial value
    const controllerCoronal = this.gui.addController(
      'Coronal (P - A)', 0, { folderName : folderName }
    ).min(-128).max(128).step(0.1).decimals( 1 ).onChange((v) => {
      this.canvas.setSliceCrosshair({ y : v , centerCrosshair : true });
      this.broadcast();
    });

    const controllerAxial = this.gui
      .addController('Axial (I - S)', 0, { folderName : folderName })
      .min(-128).max(128).step(0.1).decimals( 1 ).onChange((v) => {
        // this.setSlice({ z : v });
        this.canvas.setSliceCrosshair({ z : v , centerCrosshair : true });
        this.broadcast();
      });

    const controllerSagittal = this.gui
      .addController('Sagittal (L - R)', 0, { folderName : folderName })
      .min(-128).max(128).step(0.1).decimals( 1 ).onChange((v) => {
        // this.setSlice({ x : v });
        this.canvas.setSliceCrosshair({ x : v , centerCrosshair : true });
        this.broadcast();
      });

    const tmpVec3 = new Vector3();
    const tmpMat4 = new Matrix4();

    const parseRASString = (v) => {
      const va = v.split(/[, ]+/g);
      if( va.length != 3 ) { return; }
      for(let i = 0; i < 3; i++) {
        const tmp = parseFloat(va[i]);
        if(isNaN(tmp)) { return; }
        va[i] = tmp;
      }
      return va;
    };

    this.gui
      .addController(
        'Crosshair ScanRAS', "0.00, 0.00, 0.00",
        {
          folderName: folderName,
          tooltip : { description : "Scanner (T1 MRI) RAS coordinate" }
        })
      .onChange(v => {

        const worldToScanner = this.canvas.get_state("tkrRAS_Scanner");
        if(!worldToScanner || !worldToScanner.isMatrix4) { return; }

        const va = parseRASString(v);
        if(!va) { return; }

        tmpMat4.copy(worldToScanner).invert();

        // set crosshair
        tmpVec3.fromArray(va).applyMatrix4( tmpMat4 );

        tmpVec3.centerCrosshair = true;
        this.canvas.setSliceCrosshair( tmpVec3 );
      });

    this.gui
      .addController(
        'Crosshair tkrRAS', "0.00, 0.00, 0.00",
        {
          folderName: folderName,
          tooltip : { description : "FreeSurfer tk-registered surface RAS coordinate" }
        })
      .onChange(v => {

        const va = parseRASString(v);
        if(!va) { return; }

        // set crosshair
        tmpVec3.fromArray(va);

        tmpVec3.centerCrosshair = true;
        this.canvas.setSliceCrosshair( tmpVec3 );
      });

    this.gui
      .addController(
        'Affine MNI152', "0.00, 0.00, 0.00",
        {
          folderName: folderName,
          tooltip : { description : "MNI152 coordinate with affine transform (coarse estimate)" }
        })
      .onChange(v => {

        const worldToMNI305 = this.canvas.get_state("tkrRAS_MNI305");
        if(!worldToMNI305 || !worldToMNI305.isMatrix4) { return; }

        const va = parseRASString(v);
        if(!va) { return; }

        const MNI152ToWorld = tmpMat4.copy(worldToMNI305)
          .premultiply( CONSTANTS.MNI305_to_MNI152 )
          .invert();

        // set crosshair
        tmpVec3.fromArray(va).applyMatrix4( MNI152ToWorld );

        tmpVec3.centerCrosshair = true;
        this.canvas.setSliceCrosshair( tmpVec3 );
      })


    const controllerOverlayCoronal = this.gui
      .addController('Overlay Coronal', false, { folderName : folderName })
      .onChange((v) => {
        this.showSlices( 'coronal', v );
        this.broadcast();
      });

    const controllerOverlayAxial = this.gui
      .addController('Overlay Axial', false, { folderName : folderName })
      .onChange((v) => {
        this.showSlices( 'axial', v );
        this.broadcast();
      });

    const controllerOverlaySagittal = this.gui
      .addController('Overlay Sagittal', false, { folderName : folderName })
      .onChange((v) => {
        this.showSlices( 'sagittal', v );
        this.broadcast();
      });

    // register keyboard shortcuts

    // Coronal
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_OVERLAY_CORONAL,
      shiftKey  : true,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_OVERLAY_CORONAL,
        name    : 'Overlay Coronal',
        folderName : folderName,
        description : "Show or hide the coronal slice in the 3D view.",
      },
      callback  : () => {
        const _v = controllerOverlayCoronal.getValue();
        controllerOverlayCoronal.setValue( !_v );
      }
    });
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_MOVE_CORONAL,
      // shiftKey  : true,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_MOVE_CORONAL,
        name    : 'Coronal (P - A)',
        folderName : folderName,
        description : "Move the coronal slice anterior (e) or posterior (E).",
      },
      callback  : ( event ) => {
        const _v = controllerCoronal.getValue();
        if( event.shiftKey ){
          controllerCoronal.setValue( _v - 1 );
        } else {
          controllerCoronal.setValue( _v + 1 );
        }
      }
    });

    // Axial
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_OVERLAY_AXIAL,
      shiftKey  : true,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_OVERLAY_AXIAL,
        name    : 'Overlay Axial',
        folderName : folderName,
        description : "Show or hide the axial slice in the 3D view.",
      },
      callback  : () => {
        const _v = controllerOverlayAxial.getValue();
        controllerOverlayAxial.setValue( !_v );
      }
    });
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_MOVE_AXIAL,
      // shiftKey  : true,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_MOVE_AXIAL,
        name    : 'Axial (I - S)',
        folderName : folderName,
        description : "Move the axial slice superior (q) or inferior (Q).",
      },
      callback  : ( event ) => {
        const _v = controllerAxial.getValue();
        if( event.shiftKey ){
          controllerAxial.setValue( _v - 1 );
        } else {
          controllerAxial.setValue( _v + 1 );
        }
      }
    });

    // Sagittal
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_OVERLAY_SAGITTAL,
      shiftKey  : true,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_OVERLAY_SAGITTAL,
        name    : 'Overlay Sagittal',
        folderName : folderName,
        description : "Show or hide the sagittal slice in the 3D view.",
      },
      callback  : () => {
        const _v = controllerOverlaySagittal.getValue();
        controllerOverlaySagittal.setValue( !_v );
      }
    });
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_MOVE_SAGITTAL,
      // shiftKey  : true,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_MOVE_SAGITTAL,
        name    : 'Sagittal (L - R)',
        folderName : folderName,
        description : "Move the sagittal slice right (w) or left (W).",
      },
      callback  : ( event ) => {
        const _v = controllerSagittal.getValue();
        if( event.shiftKey ){
          controllerSagittal.setValue( _v - 1 );
        } else {
          controllerSagittal.setValue( _v + 1 );
        }
      }
    });

  }

  ViewerControlCenter.prototype.addPreset_sideViewElectrodeThreshold = function(){
    const folderName = CONSTANTS.FOLDERS[ 'side-electrode-dist' ];

    const renderDistances = {
      near: 1,
      far: 1
    };

    // show electrodes trimmed
    this.gui.addController("Frustum", { min : -1, max : 1 }, {
      folderName : folderName, type : "interval",
      tooltip : {
        description : "How far in front of and behind each slice the slice panels show contacts " +
          "and other objects.",
      },
    })
      .min(-15).max(15).step(0.1)
      .onChange(v => {
        if ( !v ) { return; }
        let vnear = typeof v.min === "number" ? v.min : renderDistances.near,
            vfar = typeof v.max === "number" ? v.max : renderDistances.far;
        if ( vnear < 0 ) { vnear = - vnear; }
        if ( vnear >= 15 ) { vnear = 250; }
        if ( vnear < 0.1 ) { vnear = 0.1; }
        if ( vfar < 0 ) { vfar = - vfar; }
        if ( vfar >= 15 ) { vfar = 250; }
        if ( vfar < 0.1 ) { vfar = 0.1; }
        renderDistances.near = vnear;
        renderDistances.far = vfar;

        this.canvas.setVoxelRenderDistance({
          distance : renderDistances
        });

        this.broadcast();
        this.canvas.needsUpdate = true;
      })
      .setValue({ min : -1, max : 1 });

    // this.gui.addController('Frustum Near', 1, { folderName : folderName })
    //   .min(0.1).max(15).step(0.1)
    //   .onChange((v) => {
    //     if( typeof v !== 'number' ) { return; }
    //     if( v >= 15 ) {
    //       v = 250;
    //     } else if (v < 0.1) {
    //       v = 0.1;
    //     }
    //     renderDistances.near = v;
    //     this.canvas.setVoxelRenderDistance({
    //       distance : renderDistances
    //     });
    //     // type : "viewerApp.canvas.setVoxelRenderDistance",
    //     // this.canvas.sideCanvasList.coronal.renderThreshold = v;
    //     // this.canvas.sideCanvasList.axial.renderThreshold = v;
    //     // this.canvas.sideCanvasList.sagittal.renderThreshold = v;
    //     this.broadcast();
    //     this.canvas.needsUpdate = true;
    //   })
    //   .setValue( 1 );

    // this.gui.addController('Frustum Far', 1, { folderName : folderName })
    //   .min(0.1).max(15).step(0.1)
    //   .onChange((v) => {
    //     if( typeof v !== 'number' ) { return; }
    //     if( v >= 15 ) {
    //       v = 250;
    //     } else if (v < 0.1) {
    //       v = 0.1;
    //     }
    //     renderDistances.far = v;
    //     this.canvas.setVoxelRenderDistance({
    //       distance : renderDistances
    //     });
    //     // type : "viewerApp.canvas.setVoxelRenderDistance",
    //     // this.canvas.sideCanvasList.coronal.renderThreshold = v;
    //     // this.canvas.sideCanvasList.axial.renderThreshold = v;
    //     // this.canvas.sideCanvasList.sagittal.renderThreshold = v;
    //     this.broadcast();
    //     this.canvas.needsUpdate = true;
    //   })
    //   .setValue( 1 );
  }

  return( ViewerControlCenter );

}

export { registerPresetSliceOverlay };
