import { CONSTANTS } from '../core/constants.js';
import { getThreeBrainInstance } from '../geometry/abstract.js';
import { ColorMapKeywords } from '../core/CustomLut.js';
import { SHARED_SETTINGS } from '../core/SharedSettings.js';

// 11. surface type
// 12. Hemisphere material/transparency
// surface color

function registerPresetSurface( ViewerControlCenter ){


  ViewerControlCenter.prototype.addPreset_surface_type2 = function(){

    const folderName = CONSTANTS.FOLDERS[ 'surface-selector' ],
          initialSurfaceType = this.canvas.get_state( 'surface_type' ) || 'pial',
          surfaceTypeChoices = this.canvas.getAllSurfaceTypes().cortical,
          initialMaterialType = this.canvas.get_state( 'surface_material_type' ) || 'MeshPhysicalMaterial',
          materialChoices = ['MeshPhysicalMaterial', 'MeshLambertMaterial'],
          corticalDisplay = ['normal', 'mesh clipping x 0.3', 'mesh clipping x 0.1', 'wireframe', 'hidden'];

    if( !Array.isArray( surfaceTypeChoices ) || surfaceTypeChoices.length === 0 ){ return; }

    const controllerSurfaceMaterial = this.gui
      .addController('Surface Material', "", {
                      args : materialChoices, folderName : folderName })
      .onChange((v) => {
        this.canvas.set_state( 'surface_material_type', v );
        // this.fire_change({ 'surface_material' : v });
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    controllerSurfaceMaterial.setValue( initialMaterialType );
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_MATERIAL,
      shiftKey  : true,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_MATERIAL,
        name    : 'Surface Material',
        folderName : folderName,
        description : [
          "Change how the surfaces are lit:",
          "  - 'MeshPhysicalMaterial': glossy",
          "  - 'MeshLambertMaterial': matte",
        ].join("\n"),
      },
      callback  : ( event ) => {
        const selectedType = controllerSurfaceMaterial.getValue();
        let selectedIndex = ( materialChoices.indexOf( selectedType ) + 1 );
        selectedIndex = selectedIndex % materialChoices.length;
        if( selectedIndex >= 0 ){
          controllerSurfaceMaterial.setValue( materialChoices[ selectedIndex ] );
        }
      }
    });

    const controllerSurfaceType = this.gui
      .addController( 'Surface Type' , "" ,
                      {args : surfaceTypeChoices, folderName : folderName })
      .onChange((v) => {
        this.canvas.switch_subject( '/', { 'surface_type': v });

        // check if morph is feasible
        const subjectCode = this.canvas.get_state("target_subject");
        let surfaceUseMorph = false;

        let pialSurfaceSummary, targetSurfaceSummary;

        try {
          const morphDuration = 2;
          pialSurfaceSummary = this.canvas.getSurfaceSummary( subjectCode, "pial" );
          targetSurfaceSummary = this.canvas.getSurfaceSummary( subjectCode, v );

          if(
            // summary exist
            pialSurfaceSummary && targetSurfaceSummary &&

            // morph is available!
            pialSurfaceSummary.left.nvertices === targetSurfaceSummary.left.nvertices &&
            pialSurfaceSummary.right.nvertices === targetSurfaceSummary.right.nvertices
          ) {
            const pialSurfaces = this.canvas.getSurfaces( subjectCode, "pial" );
            let targetSurfaces;
            if( v === "pial" || v === "pial.T1" ) {
              targetSurfaces = { "left" : null, "right" : null };
            } else {
              targetSurfaces = this.canvas.getSurfaces( subjectCode, v );
            }

            getThreeBrainInstance( pialSurfaces.left ).useMorphTarget( targetSurfaces.left, { duration : morphDuration } );
            getThreeBrainInstance( pialSurfaces.right ).useMorphTarget( targetSurfaces.right, { duration : morphDuration } );

            surfaceUseMorph = true;
          }
        } catch (e) {
          console.warn(e);
        }

        this.canvas.set_state("surfaceUseMorph", surfaceUseMorph);
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    controllerSurfaceType.setValue( initialSurfaceType );
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_SURFACE,
      shiftKey  : true,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_SURFACE,
        name    : 'Surface Type',
        folderName : folderName,
        description : "Cycle through the subject's surfaces, such as pial, white and " +
          "inflated.",
      },
      callback  : ( event ) => {
        const selectedType = controllerSurfaceType.getValue();
        let selectedIndex = ( surfaceTypeChoices.indexOf( selectedType ) + 1 );
        selectedIndex = selectedIndex % surfaceTypeChoices.length;
        if( selectedIndex >= 0 ){
          controllerSurfaceType.setValue( surfaceTypeChoices[ selectedIndex ] );
        }
      }
    });



    const overlayChoices = ['disabled', 'axial', 'coronal', 'sagittal'];
    const controllerClippingPlane = this.gui
      .addController(
        'Clipping Plane', 'disabled',
        { args : overlayChoices, folderName : folderName }
      )
      .onChange((v) => {
        this.canvas.set_state( "surfaceClippingPlane", v );
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_CLIPPING_PLANE,
      shiftKey  : false,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_CLIPPING_PLANE,
        name    : 'Clipping Plane',
        folderName : folderName,
        description : [
          "Cut away the surface in front of a slice, to show the MRI slice:",
          "  - 'disabled': no cut",
          "  - 'axial', 'coronal', 'sagittal': the slice to cut at",
        ].join("\n"),
      },
      callback  : ( event ) => {
        let idx = overlayChoices.indexOf( controllerClippingPlane.getValue() ) + 1;
        if( idx >= overlayChoices.length ) {
          idx = 0;
        }
        controllerClippingPlane.setValue( overlayChoices[ idx ] );
      }
    });


    const ctrlLHStyle = this.gui
      .addController('Left Hemisphere', 'normal', { args : corticalDisplay , folderName : folderName })
      .onChange((v) => {
        // corticalDisplay = ['normal', 'mesh clipping x 0.3', 'mesh clipping x 0.1', 'wireframe', 'hidden'];
        if( !v ) { return; }
        switch (v) {
          case 'normal':
          case 'wireframe':
          case 'hidden':
            this.canvas.switch_subject( '/', { 'material_type_left': v });
            ctrlLHThre.setValue( 1.0 );
            break;
          case 'mesh clipping x 0.3':
            this.canvas.switch_subject( '/', { 'material_type_left': 'normal' });
            ctrlLHThre.setValue( 0.3 );
            break;
          case 'mesh clipping x 0.1':
            this.canvas.switch_subject( '/', { 'material_type_left': 'normal' });
            ctrlLHThre.setValue( 0.1 );
            break;
          default:
            return;
        }

        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_LEFT,
      shiftKey  : false,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_LEFT,
        name    : 'Left Hemisphere',
        folderName : folderName,
        description : [
          "Change how the left hemisphere is shown:",
          "  - 'normal': solid",
          "  - 'mesh clipping x 0.3': the front is cut away to see inside",
          "  - 'mesh clipping x 0.1': more is cut away",
          "  - 'wireframe': mesh lines only",
          "  - 'hidden': not shown",
        ].join("\n"),
      },
      callback  : ( event ) => {
        let styleIndex = (corticalDisplay.indexOf( ctrlLHStyle.getValue() ) + 1) % corticalDisplay.length;
        if( styleIndex >= 0 ){
          ctrlLHStyle.setValue( corticalDisplay[ styleIndex ] );
        }
      }
    });

    const ctrlRHStyle = this.gui
      .addController('Right Hemisphere', 'normal', { args : corticalDisplay, folderName : folderName })
      .onChange((v) => {
        // corticalDisplay = ['normal', 'mesh clipping x 0.3', 'mesh clipping x 0.1', 'wireframe', 'hidden'];
        if( !v ) { return; }
        switch (v) {
          case 'normal':
          case 'wireframe':
          case 'hidden':
            this.canvas.switch_subject( '/', { 'material_type_right': v });
            ctrlRHThre.setValue( 1.0 );
            break;
          case 'mesh clipping x 0.3':
            this.canvas.switch_subject( '/', { 'material_type_right': 'normal' });
            ctrlRHThre.setValue( 0.3 );
            break;
          case 'mesh clipping x 0.1':
            this.canvas.switch_subject( '/', { 'material_type_right': 'normal' });
            ctrlRHThre.setValue( 0.1 );
            break;
          default:
            return;
        }
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_RIGHT,
      shiftKey  : false,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_RIGHT,
        name    : 'Right Hemisphere',
        folderName : folderName,
        description : [
          "Change how the right hemisphere is shown:",
          "  - 'normal': solid",
          "  - 'mesh clipping x 0.3': the front is cut away to see inside",
          "  - 'mesh clipping x 0.1': more is cut away",
          "  - 'wireframe': mesh lines only",
          "  - 'hidden': not shown",
        ].join("\n"),
      },
      callback  : ( event ) => {
        let styleIndex = (corticalDisplay.indexOf( ctrlRHStyle.getValue() ) + 1) % corticalDisplay.length;
        if( styleIndex >= 0 ){
          ctrlRHStyle.setValue( corticalDisplay[ styleIndex ] );
        }
      }
    });

    const ctrlLHOpacity = this.gui
      .addController('Left Opacity', 1.0, { folderName : folderName })
      .min( 0.1 ).max( 1 ).decimals( 1 )
      .onChange((v) => {
        this.canvas.switch_subject( '/', { 'surface_opacity_left': v });
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_LEFT_OPACITY,
      shiftKey  : true,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_LEFT_OPACITY,
        name    : 'Left Opacity',
        folderName : folderName,
        description : "Make the left hemisphere more transparent with each press, then " +
          "opaque again.",
      },
      callback  : ( event ) => {
        let opacity = ctrlLHOpacity.getValue() - 0.3;
        if( opacity < 0 ){ opacity = 1; }
        ctrlLHOpacity.setValue( opacity );
      }
    });

    const ctrlRHOpacity = this.gui
      .addController('Right Opacity', 1.0, { folderName : folderName })
      .min( 0.1 ).max( 1 ).decimals( 1 )
      .onChange((v) => {
        this.canvas.switch_subject( '/', { 'surface_opacity_right': v });
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_RIGHT_OPACITY,
      shiftKey  : true,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_RIGHT_OPACITY,
        name    : 'Right Opacity',
        folderName : folderName,
        description : "Make the right hemisphere more transparent with each press, then " +
          "opaque again.",
      },
      callback  : ( event ) => {
        let opacity = ctrlRHOpacity.getValue() - 0.3;
        if( opacity < 0 ){ opacity = 1; }
        ctrlRHOpacity.setValue( opacity );
      }
    });

    const ctrlLHThre = this.gui
      .addController('Left Mesh Clipping', 1.0, {
        folderName : folderName,
        tooltip : {
          description : "Cut away the front of the left hemisphere to see inside; lower values " +
            "cut more.",
        },
      })
      .min( 0.1 ).max( 1 ).decimals( 1 )
      .onChange((v) => {
        if( typeof v !== "number" ) {
          v = 1.0;
        }
        this.canvas.set_state( 'surface_mesh_clipping_left', v );
        this.broadcast();
        this.canvas.needsUpdate = true;
      });


    const ctrlRHThre = this.gui
      .addController('Right Mesh Clipping', 1.0, {
        folderName : folderName,
        tooltip : {
          description : "Cut away the front of the right hemisphere to see inside; lower values " +
            "cut more.",
        },
      })
      .min( 0.1 ).max( 1 ).decimals( 1 )
      .onChange((v) => {
        if( typeof v !== "number" ) {
          v = 1.0;
        }
        this.canvas.set_state( 'surface_mesh_clipping_right', v );
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

  };

  ViewerControlCenter.prototype.addPreset_surface_subcortical = function(){

    const folderName = CONSTANTS.FOLDERS[ 'surface-selector' ],
          surfaceTypeChoices = this.canvas.getAllSurfaceTypes().subcortical,
          subcorticalDisplay = ['none', 'both', 'left', "right"];

    if( !Array.isArray( surfaceTypeChoices ) || surfaceTypeChoices.length === 0 ){ return; }

    const controllerSubcorticalDisplay = this.gui
      .addController( 'Subcortical Surface' , "both" ,
                      {
                        args : subcorticalDisplay, folderName : folderName,
                        tooltip : {
                          description : "Which subcortical surfaces to show: both sides, one " +
                            "side, or none.",
                        },
                      })
      .onChange((v) => {
        this.canvas.set_state( "subcortical_display", v );
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    this.canvas.set_state( "subcortical_display", "both" );

    this.gui
      .addController('Sub-Left Opacity', 0.5, {
        folderName : folderName,
        tooltip : { description : "Opacity of the left subcortical surfaces." },
      })
      .min( 0.1 ).max( 1 ).decimals( 1 )
      .onChange((v) => {
        this.canvas.set_state( "subcortical_opacity_left", v );
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    this.canvas.set_state( "subcortical_opacity_left", 0.5 );

    this.gui
      .addController('Sub-Right Opacity', 0.5, {
        folderName : folderName,
        tooltip : { description : "Opacity of the right subcortical surfaces." },
      })
      .min( 0.1 ).max( 1 ).decimals( 1 )
      .onChange((v) => {
        this.canvas.set_state( "subcortical_opacity_right", v );
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    this.canvas.set_state( "subcortical_opacity_right", 0.5 );

  }

  ViewerControlCenter.prototype.addPreset_surface_color = function(){
    const folderName = CONSTANTS.FOLDERS[ 'surface-selector' ],
          maps = {
            'vertices' : CONSTANTS.VERTEX_COLOR,
            'sync from voxels' : CONSTANTS.VOXEL_COLOR,
            'sync from electrodes' : CONSTANTS.ELECTRODE_COLOR,
            'none' : CONSTANTS.DEFAULT_COLOR,
          },
          options = Object.keys( maps );

    // Collects the metadata of a vertex data across every surface of the
    // current subject; hemispheres share the same annotation labels, so the
    // label sets are unioned.
    const collectVertexDataInfo = ( dataName ) => {
      let isContinuous, min = Infinity, max = -Infinity;
      const labels = new Set();
      let found = false;

      this.canvas.threebrain_instances.forEach( inst => {
        if( !inst || !inst.isFreeMesh ) { return; }
        if( typeof inst.getVertexDataInfo !== "function" ) { return; }
        const info = inst.getVertexDataInfo( dataName );
        if( !info ) { return; }
        found = true;
        isContinuous = info.isContinuous;
        if( info.isContinuous ) {
          if( info.min < min ) { min = info.min; }
          if( info.max > max ) { max = info.max; }
        } else if ( info.labels ) {
          info.labels.forEach( labelName => { labels.add( `${ labelName }` ); } );
        }
      });

      if( !found ) { return; }
      return {
        isContinuous  : isContinuous,
        min           : min,
        max           : max,
        labels        : [ ...labels ],
      };
    };

    // color map and range only apply to continuous vertex data; controllers
    // are addressed by name because `Surface Color` fires before they exist
    const surfaceColorMapControllers = [
      'Surface Color Map', 'Surface Color Min', 'Surface Color Max'
    ];
    const updateSurfaceColorMapVisibility = () => {
      if(
        this.canvas.get_state( "surface_color_type", "vertices" ) === "vertices" &&
        this.canvas.get_state( "surfaceColorDataType", "none" ) === "continuous"
      ) {
        this.gui.showControllers( surfaceColorMapControllers, folderName );
      } else {
        this.gui.hideControllers( surfaceColorMapControllers, folderName );
      }
    };

    const ctrlSurfaceColorType = this.gui
      .addController('Surface Color', "none", {
        args : options, folderName : folderName,
        tooltip : {
          description : [
            "Where the surface colors come from:",
            "  - 'vertices': data loaded with the surfaces (Surface Color Data)",
            "  - 'sync from voxels': the volume in Voxel Type",
            "  - 'sync from electrodes': the colors of nearby contacts",
            "  - 'none': no data colors",
          ].join("\n"),
        },
      })
      .onChange((v) => {

        // the threshold mask gates any overlay, hence it is available in every
        // mode but `none`
        const thresholdControllers = [
          'Surface Threshold Data', 'Surface Threshold Range', 'Surface Threshold Method'
        ];

        switch (v) {
          case "sync from voxels":
            this.gui.showControllers(['Sigma', 'Blend Factor', ...thresholdControllers], folderName );
            this.gui.hideControllers(['Decay', 'Range Limit', "Surface Color Data"], folderName );
            break;

          case "sync from electrodes":
            this.gui.showControllers(['Decay', 'Range Limit', 'Blend Factor', ...thresholdControllers], folderName );
            this.gui.hideControllers(['Sigma', "Surface Color Data"], folderName );
            break;

          case "vertices":
            this.gui.showControllers(['Blend Factor', "Surface Color Data", ...thresholdControllers], folderName );
            this.gui.hideControllers(['Sigma', 'Decay', 'Range Limit'], folderName );
            break;

          default:
            // none
            v = "none";
            this.gui.hideControllers([
              'Blend Factor', 'Sigma', 'Decay', 'Range Limit', "Surface Color Data",
              ...thresholdControllers
            ], folderName );
        }

        if( v !== "none" && this.canvas.get_state( "surfaceThresholdType", "discrete" ) !== "continuous" ) {
          // the method only applies to continuous thresholds
          this.gui.hideControllers( 'Surface Threshold Method', folderName );
        }

        this.canvas.set_state( "surface_color_type", v);
        updateSurfaceColorMapVisibility();
        // this.fire_change({ 'surface_color_type' : v });
        this.broadcast();
        this.canvas.needsUpdate = true;
      })
      .setValue( this.canvas.get_state("surface_color_type", 'vertices') );

    this.gui
      .addController( "Blend Factor", 1.0, {
        folderName : folderName,
        tooltip : {
          description : "How much the data colors cover the surface's own color; higher shows " +
            "more data color.",
        },
      } )
      .min( 0 ).max( 1 ).decimals( 2 )
      .onChange((v) => {
        if( typeof(v) != "number" ){
          v = 1;
        } else if( v < 0 ){
          v = 0;
        } else if (v > 1){
          v = 1;
        }
        // this.set_surface_ctype( true, { 'blend' : v } );
        this.canvas.set_state("surface_color_blend", v);
        this.canvas.needsUpdate = true;
      }).setValue( 1.0 );

    // ---------- for node-color -----------------------------------------------

    // get all possible annotations
    const _annotationCounts = { '[none]' : true };
    this.canvas.threebrain_instances.forEach(inst => {
      if(!inst || !inst.isFreeMesh) { return; }
      if(!Array.isArray(inst._annotationList)) { return; }
      inst._annotationList.forEach(nm => {
        _annotationCounts[ nm ] = true;
      });
    });
    const annotationList = Object.keys( _annotationCounts );
    annotationList.push("[custom measurement]");
    annotationList.push("[custom annotation]");

    const ctrlVertAnnot = this.gui
      .addController("Surface Color Data", '[none]', {
        args: annotationList,
        folderName : folderName })
      .onChange((v) => {
        this.canvas.set_state("surfaceAnnotation", v);
        resetSurfaceColorRange( v );
        this.canvas.needsUpdate = true;
      });

    const defaultSurfaceColorMap = SHARED_SETTINGS.OBJECT_COLORS[ "lh.pial" ].continuous;
    this.gui
      .addController("Surface Color Map", defaultSurfaceColorMap, {
        args: Object.keys( ColorMapKeywords ),
        folderName : folderName,
        tooltip : { description : "Color map of continuous surface data." } })
      .onChange((v) => {
        if( !ColorMapKeywords[ v ] ) { return; }
        this.canvas.set_state("surfaceColorMap", v);
        // drag-and-drop color map selectors created later start with this map
        SHARED_SETTINGS.OBJECT_COLORS[ "lh.pial" ].continuous = v;
        SHARED_SETTINGS.OBJECT_COLORS[ "rh.pial" ].continuous = v;
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    this.canvas.set_state("surfaceColorMap", defaultSurfaceColorMap);

    const updateSurfaceColorRange = () => {
      this.canvas.set_state("surfaceColorRange", [
        Number( ctrlSurfaceColorMin.getValue() ),
        Number( ctrlSurfaceColorMax.getValue() ),
      ]);
      this.broadcast();
      this.canvas.needsUpdate = true;
    };

    // bounds are placeholders until a continuous data is selected
    const ctrlSurfaceColorMin = this.gui
      .addController("Surface Color Min", -1, {
        folderName : folderName,
        tooltip : { description : "Value at the low end of the surface color map." },
      })
      .min( -1 ).max( 1 )
      .onChange( updateSurfaceColorRange );

    const ctrlSurfaceColorMax = this.gui
      .addController("Surface Color Max", 1, {
        folderName : folderName,
        tooltip : { description : "Value at the high end of the surface color map." },
      })
      .min( -1 ).max( 1 )
      .onChange( updateSurfaceColorRange );

    // Resets the color range to the symmetric range `[-max|v|, max|v|]` of the selected
    // data, shared by both hemispheres; non-continuous data leave the range to
    // the surfaces.
    const resetSurfaceColorRange = ( dataName ) => {
      const info = collectVertexDataInfo( dataName );

      if( !info || !info.isContinuous ) {
        this.canvas.set_state("surfaceColorDataType", info ? "discrete" : "none");
        this.canvas.set_state("surfaceColorRange", undefined);
        updateSurfaceColorMapVisibility();
        return;
      }

      let absMax = Math.max( Math.abs( info.min ), Math.abs( info.max ) );
      if( !Number.isFinite( absMax ) || absMax <= 0 ) { absMax = 1; }

      // the slider step is two digits below the data magnitude, and the bound
      // is rounded outwards to it
      const magnitude = Math.floor( Math.log10( absMax ) ) - 2,
            step = Math.pow( 10, magnitude ),
            decimals = Math.max( 0, -magnitude ),
            bound = parseFloat( ( Math.ceil( absMax / step - 1e-9 ) * step ).toFixed( decimals ) );

      [ ctrlSurfaceColorMin, ctrlSurfaceColorMax ].forEach( ctrl => {
        ctrl.min( -bound ).max( bound ).step( step ).decimals( decimals );
      });

      this.canvas.set_state("surfaceColorDataType", "continuous");
      ctrlSurfaceColorMin.setValue( -bound );
      ctrlSurfaceColorMax.setValue( bound );
      updateSurfaceColorMapVisibility();
    };

    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_SURFACE_COLOR,
      shiftKey  : false,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_SURFACE_COLOR,
        name    : "Surface Color Data",
        folderName : folderName,
        description : "Cycle through the data that colors the surfaces (such as sulc or " +
          "an annotation) while Surface Color is 'vertices'.",
      },
      callback  : ( event ) => {
        // options
        let selectedIndex = (annotationList.indexOf( ctrlVertAnnot.getValue() ) + 1) % annotationList.length;
        if( selectedIndex >= 0 ){
          ctrlVertAnnot.setValue( annotationList[ selectedIndex ] );
        }
      }
    });

    // ---------- for node-threshold -------------------------------------------

    // remembers the continuous range so it survives a round-trip through a
    // discrete threshold data
    let continuousThresholdRange = '';

    const ctrlSurfaceThresholdData = this.gui
      .addController("Surface Threshold Data", '[none]', {
        args: annotationList,
        folderName : folderName,
        tooltip : {
          description : "Show data colors only where this surface data passes Surface Threshold " +
            "Range.",
        } })
      .onChange((v) => {
        const info = collectVertexDataInfo( v );

        if( !info ) {
          // [none], or a data that cannot be thresholded
          this.canvas.set_state("surfaceThresholdData", "[none]");
          this.canvas.set_state("surfaceThresholdType", "continuous");
          this.gui.hideControllers( 'Surface Threshold Method', folderName );
          ctrlSurfaceThresholdRange.setValue('');
        } else if ( info.isContinuous ) {
          this.canvas.set_state("surfaceThresholdType", "continuous");
          this.canvas.set_state("surfaceThresholdData", v);
          this.gui.showControllers( 'Surface Threshold Method', folderName );
          ctrlSurfaceThresholdRange.setValue( continuousThresholdRange );
        } else {
          this.canvas.set_state("surfaceThresholdType", "discrete");
          this.canvas.set_state("surfaceThresholdData", v);
          this.gui.hideControllers( 'Surface Threshold Method', folderName );
          // default to every label, i.e. nothing is masked out
          ctrlSurfaceThresholdRange.setValue( info.labels.join('|') );
        }

        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    const ctrlSurfaceThresholdRange = this.gui
      .addController("Surface Threshold Range", '', {
        folderName : folderName,
        tooltip : {
          description : "The values that pass: numbers for continuous data (see Surface " +
            "Threshold Method), or labels separated by | for an annotation.",
        },
      })
      .onChange((v) => {
        const isContinuous = this.canvas.get_state( "surfaceThresholdType", "discrete" ) === "continuous";
        v = `${ v }`;
        let candidates = v.split(/[\|,]/).map((x) => { return(x.trim()); });

        if( isContinuous ) {
          candidates = candidates.map(x => { return(parseFloat(x)); })
                                 .filter(x => { return(!isNaN(x)); });
          continuousThresholdRange = v;
        }

        this.canvas.set_state("surfaceThresholdValues", candidates);
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    this.gui
      .addController("Surface Threshold Method", '|v| >= T1', {
        args : CONSTANTS.THRESHOLD_OPERATORS, folderName : folderName,
        tooltip : {
          description : "How Surface Threshold Range applies to continuous data, such as |v| >= " +
            "T1 or v in [T1, T2].",
        } })
      .onChange((v) => {
        const op = CONSTANTS.THRESHOLD_OPERATORS.indexOf(v);
        if( op < 0 ) { return; }
        this.canvas.set_state("surfaceThresholdMethod", op);
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    this.canvas.set_state("surfaceThresholdMethod", 2);

    // ---------- for voxel-color ----------------------------------------------

    const map_delta = this.gui
      .addController("Sigma", 1, {
        folderName : folderName,
        tooltip : {
          description : "How much the volume colors are smoothed on the surface (sync from " +
            "voxels).",
        },
      }).min( 0 ).max( 10 )
      .onChange((v) => {
        if( v !== undefined ){
          if( v < 0 ){ v = 0; }
          // this.set_surface_ctype( true, { 'sigma' : v } );
          this.canvas.set_state("surface_color_sigma", v);
          this.canvas.needsUpdate = true;
        }
      }).setValue( 1 );

    // ---------- for electrode maps -------------------------------------------
    this.gui.addController("Decay", 0.6, {
      folderName : folderName,
      tooltip : {
        description : "How fast contact colors fade with distance on the surface (sync from " +
          "electrodes).",
      },
    })
      .min( 0.05 ).max( 1 ).step( 0.05 ).decimals( 2 )
      .onChange((v) => {
        if( v !== undefined ){
          if( v < 0.05 ){ v = 0.05; }
          // this.set_surface_ctype( true, { 'decay' : v } );
          this.canvas.set_state("surface_color_decay", v);
          this.canvas.needsUpdate = true;
        }
      }).setValue( 0.6 );

    this.gui.addController("Range Limit", 5.0, {
      folderName : folderName,
      tooltip : {
        description : "How far from each contact its color reaches on the surface (sync from " +
          "electrodes).",
      },
    })
      .min( 1.0 ).max( 30.0 ).step( 1.0 ).decimals( 1 )
      .onChange((v) => {
        if( v !== undefined ){
          if( v < 1.0 ){ v = 1.0; }
          // this.set_surface_ctype( true, { 'radius' : v } );
          this.canvas.set_state("surface_color_radius", v);
          this.canvas.needsUpdate = true;
        }
      }).setValue( 5.0 );

    // 'elec_decay'        : { value : 2.0 },
    // 'blend_factor'      : { value : 0.4 }


    // `Surface Threshold Method` and the color map only apply to continuous
    // data, and both the threshold and the color data default to `[none]`
    this.gui.hideControllers([
      'Sigma', 'Decay', 'Range Limit', 'Surface Threshold Method',
      ...surfaceColorMapControllers
    ], folderName);
  };

  return( ViewerControlCenter );

}

export { registerPresetSurface };
