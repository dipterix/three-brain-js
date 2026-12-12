import { CONSTANTS } from '../core/constants.js';
import { ColorMapKeywords } from '../core/CustomLut.js';
import { mergeControllerRows } from '../core/EnhancedGUIController.js';

// 17. Voxel color type

function registerPresetRaymarchingVoxels( ViewerControlCenter ){

  ViewerControlCenter.prototype.getActiveDataCube2 = function(){
    const instance = this.canvas.get_state( "activeDataCube2Instance" );
    if( instance && instance.isDataCube2 ) { return instance; }
    return;
  };

  ViewerControlCenter.prototype.getActiveSlice = function(){
    const instance = this.canvas.get_state( "activeSliceInstance" );
    if( instance && instance.isDataCube ) { return instance; }
    return;
  };


  ViewerControlCenter.prototype.addPreset_voxel = function(){
    const folderName = CONSTANTS.FOLDERS['atlas'] || 'Volume Settings';
          // _atype = this.canvas.get_state( 'atlas_type' ) || 'none';  //_s
    // Add controllers for continuous lut
    let voxelLB = -100000, voxelUB = 100000,
        voxelPaletteLB = -100000, voxelPaletteUB = 100000;
    const applyContinuousSelection = () => {
      const dataCubeInstance = this.getActiveDataCube2();
      if( !dataCubeInstance ) { return; }
      const lut = dataCubeInstance.lut;
      if( !lut || lut.mapDataType !== "continuous" ) { return; }

      if( ctrlDynamicColorMap.getValue() ) {
        // the colormap syncs with the threshold range
        dataCubeInstance._filterDataContinuous( voxelLB, voxelUB, voxelLB, voxelUB );
      } else {
        dataCubeInstance._filterDataContinuous( voxelLB, voxelUB, voxelPaletteLB, voxelPaletteUB );
      }



      const generateISOSurface = ctrlISOSurface.getValue() || false;
      if( generateISOSurface ) {
        dataCubeInstance.createISOSurface();
      }
      this.canvas.set_state( "surface_color_refresh", Date() );
      this.canvas.needsUpdate = true;
    }

    // Add controllers for discrete lut
    let selectedLabels = [];
    const applyDiscreteSelection = () => {
      const dataCubeInstance = this.getActiveDataCube2();
      if( !dataCubeInstance ) { return; }
      const lut = dataCubeInstance.lut;
      if( !lut || lut.mapDataType !== "discrete" ) { return; }
      dataCubeInstance._filterDataDiscrete( selectedLabels );

      const generateISOSurface = ctrlISOSurface.getValue() || false;
      if( generateISOSurface ) {
        dataCubeInstance.createISOSurface();
      }
      this.canvas.set_state( "surface_color_refresh", Date() );
      this.canvas.needsUpdate = true;
    }

    this._voxelLabelCache = {};

    this._onDataCube2TypeChanged = async (v) => {
      this.canvas.switch_subject( '/', {
        'atlas_type': v
      });
      const dataCubeInstance = this.getActiveDataCube2();
      if( !dataCubeInstance || !dataCubeInstance.isDataCube2 ) {
        // hide selection controllers
        this.gui.hideControllers(['Voxel Display', 'Voxel Label', 'Voxel Min', 'Voxel Max', 'ColorMap Min', 'ColorMap Max', 'Component Index',
                                  'Voxel Cmap', 'Dynamic Color Map', 'Symmetric Color Map'], folderName);
      } else {

        // Hold palette so it does not update
        dataCubeInstance._holdePalette = true;
        const selectedDataValues = dataCubeInstance._selectedDataValues;
        const opacity = dataCubeInstance.object.material.uniforms.alpha.value || 0;

        this.gui.getController('Voxel Opacity').setValue( opacity );

        if( dataCubeInstance.isDataContinuous ) {

          const nColorKeys = Object.keys(dataCubeInstance.lut.map).length;
          const lb = Math.floor( dataCubeInstance.__dataLB ),
                ub = Math.ceil( dataCubeInstance.__dataUB );
          voxelLB = Math.max( voxelLB, lb );
          voxelUB = Math.min( voxelUB, ub );
          voxelPaletteLB = dataCubeInstance.__paletteLB;
          voxelPaletteUB = dataCubeInstance.__paletteUB;

          if( Array.isArray( selectedDataValues ) && selectedDataValues.length >= 2 ) {
            if( typeof selectedDataValues[0] === "number" ) {
              voxelLB = selectedDataValues[0];
            }
            if( typeof selectedDataValues[1] === "number" ) {
              voxelUB = selectedDataValues[1];
            }
          }

          if( ctrlDynamicColorMap.getValue() ) {
            this.gui.showControllers(['Voxel Display', 'Voxel Min', 'Voxel Max', 'Component Index',
                                    'Voxel Cmap', 'Dynamic Color Map', 'Symmetric Color Map'], folderName);
            this.gui.hideControllers(['ColorMap Min', 'ColorMap Max', 'Voxel Label'], folderName);
          } else {
            this.gui.showControllers(['Voxel Display', 'Voxel Min', 'Voxel Max', 'ColorMap Min', 'ColorMap Max', 'Component Index',
                                    'Voxel Cmap', 'Dynamic Color Map', 'Symmetric Color Map'], folderName);
            this.gui.hideControllers(['Voxel Label'], folderName);
          }

          // update controllers' min, max, steps
          const stepSize = (ub - lb) / ( nColorKeys - 1 );
          ctrlContinuousThresholdLB.min( lb ).max( ub )
            .step( stepSize )
            .setValue( voxelLB ).updateDisplay();
          ctrlContinuousThresholdUB.min( lb ).max( ub )
            .step( stepSize )
            .setValue( voxelUB ).updateDisplay();

          ctrlContinuousColorLB.setValue(voxelPaletteLB).step(stepSize).updateDisplay();
          ctrlContinuousColorUB.setValue(voxelPaletteUB).step(stepSize).updateDisplay();

          ctrlContinuousColorMap.setValue("unset");
          delete dataCubeInstance._holdePalette;
          applyContinuousSelection();
        } else {
          this.gui.showControllers(['Voxel Display', 'Voxel Label', 'Component Index'], folderName);
          this.gui.hideControllers(['Voxel Min', 'Voxel Max', 'ColorMap Min', 'ColorMap Max', 'Dynamic Color Map', 'Symmetric Color Map'], folderName);
          const previousLabel = this._voxelLabelCache[ v ];

          if( typeof previousLabel === 'string' ) {
            delete dataCubeInstance._holdePalette;
            this.gui.getController('Voxel Label').setValue( previousLabel );
          } else {
            this.gui.getController('Voxel Label').setValue( "" );
            selectedLabels.length = 0;
            delete dataCubeInstance._holdePalette;
            applyDiscreteSelection();
          }
        }

        // set & reset components
        const maxComponents = dataCubeInstance.getMaxComponents();
        ctrlComponentIndex.max(maxComponents - 1).step(1).setValue(0);

      }

      const dataSliceInstance = this.getActiveSlice();
      if( dataSliceInstance ) {
        dataSliceInstance.setOverlay( dataCubeInstance );
      }

      // this.fire_change({ 'atlas_type' : v });
      this.broadcast();
      this.canvas.needsUpdate = true;
    }

    // Controls which datacube2 to display
    const voxTypeCtrl = this.gui
      .addController('Voxel Type', 'none', {args : ['none'], folderName : folderName })
      .onChange( this._onDataCube2TypeChanged );
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_VOXEL_TYPE,
      shiftKey  : false,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_VOXEL_TYPE,
        name    : 'Voxel Type',
        folderName : folderName,
        description : "Cycle through the loaded volumes (such as an atlas or a CT) and " +
          "'none'.",
      },
      callback  : ( event ) => {
        const currentValue = voxTypeCtrl.getValue();

        let cube2Types = voxTypeCtrl._allChoices;
        if( !Array.isArray(cube2Types) ) {
          cube2Types = this.canvas.get_atlas_types();
          cube2Types.push("none");
          voxTypeCtrl._allChoices = cube2Types;
        }

        let selectedIndex = ( cube2Types.indexOf( currentValue ) + 1 );
        if( selectedIndex >= cube2Types.length ) {
          selectedIndex = 0;
        }
        voxTypeCtrl.setValue( cube2Types[ selectedIndex ] );
      }
    });


    // Controls how the datacube should be displayed
    const voxelDisplayTypes = ['hidden', 'normal', 'side camera', 'main camera', 'anat. slices'];
    const ctrlDC2Display = this.gui
      .addController(
        'Voxel Display', 'normal',
        {
          args : voxelDisplayTypes,
          folderName : folderName
        })
      .onChange( (v) => {
        /*
        this.canvas.atlases.forEach( (al, subject_code) => {
          for( let atlas_name in al ){
            const m = al[ atlas_name ];
            if( m.isMesh && m.userData.instance.isThreeBrainObject ){
              const inst = m.userData.instance;
              if( inst.isDataCube2 ){
                inst.set_display_mode( v );
              }
            }
          }
        });
        */

        // TODO use event dispatcher
        this.canvas.set_state("voxelDisplay", v);
        this.canvas.set_state( "surface_color_refresh", Date() );
        this.canvas.needsUpdate = true;
      })
      .setValue( 'normal' );
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_ATLAS_MODE,
      shiftKey  : true,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_ATLAS_MODE,
        name    : 'Voxel Display',
        folderName : folderName,
        description : [
          "Change where the volume (Voxel Type) is shown:",
          "  - 'hidden': nowhere",
          "  - 'normal': in the 3D view and the slice panels",
          "  - 'side camera': in the slice panels only",
          "  - 'main camera': in the 3D view only",
          "  - 'anat. slices': on the slices only, without the 3D volume",
        ].join("\n"),
      },
      callback  : () => {
        let idx = voxelDisplayTypes.indexOf( ctrlDC2Display.getValue() ) + 1;
        if( idx >= voxelDisplayTypes.length ) { idx = 0; }

        ctrlDC2Display.setValue( voxelDisplayTypes[ idx ] );
      }
    });

    // Controls the opacity of the voxels
    this.canvas.set_state("overlayAlpha", -1);
    const ctrlVoxelOpacity = this.gui
      .addController('Voxel Opacity', 0.0, {
        folderName : folderName,
        tooltip : {
          description : "Opacity of the volume (Voxel Type); at 0 the slices show it as outlines.",
        },
      })
      .min(0).max(1).decimals(2)
      .onChange( async (v) => {
        const opa = v < 0.001 ? -1 : v;
        let inst = this.getActiveDataCube2();
        // mesh.material.uniforms.alpha.value = opa;
        if( inst ){
          inst.setOpacity( opa );
        }
        this.canvas.set_state("overlayAlpha", opa);
        // this.fire_change({ 'atlas_alpha' : opa });
        this.broadcast();
        this.canvas.needsUpdate = true;
      });



    const ctrlContinuousThresholdLB = this.gui
      .addController('Voxel Min', -100000, {
        folderName : folderName,
        tooltip : { description : "Lowest value of the volume to show." },
      })
      .min(-100000).max(100000).step( 0.1 )
      .onChange( async ( v ) => {
        voxelLB = v;

        applyContinuousSelection();
      });
    const ctrlContinuousThresholdUB = this.gui
      .addController('Voxel Max', 100000, {
        folderName : folderName,
        tooltip : { description : "Highest value of the volume to show." },
      })
      .min(-100000).max(100000).step( 0.1 )
      .onChange( async ( v ) => {
        voxelUB = v;

        applyContinuousSelection();
      });

    const ctrlComponentIndex = this.gui
      .addController('Component Index', 0, {
        folderName : folderName,
        tooltip : {
          description : "For a volume with several components (such as a 4D image), the one to " +
            "show.",
        },
      })
      .min(0).max(0).step(1)
      .onChange(v => {
        if( typeof v !== "number" || v < 0 ) { return; }
        const dataCubeInstance = this.getActiveDataCube2();
        if( !dataCubeInstance ) { return; }
        dataCubeInstance.componentIndex = v;
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    const continuousColorMaps = ["unset", ...Object.keys(ColorMapKeywords)];
    const ctrlContinuousColorMap = this.gui
      .addController('Voxel Cmap', "unset", {
        args: continuousColorMaps, folderName : folderName,
        tooltip : { description : "Color map of a volume with continuous values." },
      })
      .onChange( async ( v ) => {
        if( v === "unset" || continuousColorMaps.indexOf(v) < 0 ) { return; }
        const dataCubeInstance = this.getActiveDataCube2();
        if( !dataCubeInstance ) { return; }
        const lut = dataCubeInstance.lut;
        if( !lut || lut.mapDataType !== "continuous" ) { return; }
        dataCubeInstance.useColorLookupTable( lut, v );

        const generateISOSurface = ctrlISOSurface.getValue() || false;
        if( generateISOSurface ) {
          dataCubeInstance.createISOSurface();
        }

        this.canvas.set_state( "surface_color_refresh", Date() );
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    const ctrlDynamicColorMap = this.gui
      .addController('Dynamic Color Map', false, {
        folderName : folderName,
        tooltip : {
          description : "Stretch the color map from Voxel Min to Voxel Max, instead of ColorMap " +
            "Min to ColorMap Max.",
        },
      })
      .onChange(v => {
        if( v ) {
          this.gui.hideControllers(['ColorMap Min', 'ColorMap Max'], folderName);
        } else {
          this.gui.showControllers(['ColorMap Min', 'ColorMap Max'], folderName);
        }
        applyContinuousSelection();
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    const ctrlContinuousColorLB = this.gui
      .addController('ColorMap Min', -100000, {
        folderName : folderName,
        tooltip : { description : "Value at the low end of the color map." },
      })
      .onChange( async ( v ) => {
        voxelPaletteLB = v;

        applyContinuousSelection();
      });
    const ctrlContinuousColorUB = this.gui
      .addController('ColorMap Max', 100000, {
        folderName : folderName,
        tooltip : { description : "Value at the high end of the color map." },
      })
      .onChange( async ( v ) => {
        voxelPaletteUB = v;

        applyContinuousSelection();
      });

    this.gui
      .addController('Symmetric Color Map', false, {
        folderName : folderName,
        tooltip : {
          description : "Color by distance from Symmetric Density Value, so values the same " +
            "distance above and below it get the same color.",
        },
      })
      .onChange(v => {
        if( v ) {
          this.canvas.set_state("symmetricColorDataCube2", true);
          ctrlSymValue.show();
        } else {
          this.canvas.set_state("symmetricColorDataCube2", false);
          ctrlSymValue.hide();
        }

        applyContinuousSelection();

        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    const ctrlSymValue = this.gui
      .addController('Symmetric Density Value', 0, {
        folderName : folderName,
        tooltip : { description : "The center value of Symmetric Color Map." },
      })
      .onChange(v => {
        if( typeof v !== "number" ) { return; }
        this.canvas.set_state("symmetricValueDataCube2", v);

        applyContinuousSelection();

        this.broadcast();
        this.canvas.needsUpdate = true;
      }).hide();



    const ctrlDiscreteSelector = this.gui
      .addController('Voxel Label', "", {
        folderName : folderName,
        tooltip : {
          description : "Show only these atlas labels: numbers or ranges, such as 17, 53, " +
            "1000-1035; blank shows all.",
        },
      })
      .onFinishChange( async (v) => {
        if(typeof(v) !== "string"){ return; }
        const currentVoxelType = this.gui.getController('Voxel Type').getValue();
        if( typeof currentVoxelType === 'string' ) {
          this._voxelLabelCache[ currentVoxelType ] = v;
        }

        selectedLabels.length = 0;
        const selected = v.split(",").forEach((v) => {
          v = v.trim();
          if( v.match(/^[-]{0,1}[0-9]+$/g) ) {
            v = parseInt(v);
            if( !isNaN(v) ) {
              selectedLabels.push( v );
            }
            return;
          }

          const split = v.split(/[:-]/g);
          if( !Array.isArray(split) || split.length <= 1 ) { return; }

          const start = parseInt( split[0] ),
                end = parseInt( split[1] );
          if( isNaN(start) || isNaN(end) || start > end ) { return; }
          for(let i = start; i <= end; i++ ) {
            selectedLabels.push( i );
          }
        });

        applyDiscreteSelection();
      });

    const ctrlISOSurface = this.gui.addController('ISO Surface', false, {
      folderName : folderName,
      tooltip : {
        description : "Show the volume as a smooth surface instead of voxels in the 3D view.",
      },
    })
      .onChange( v => {
        if( v ) {
          this.canvas.set_state("voxelISOSurface", true);
          const inst = this.getActiveDataCube2();
          if( inst && !inst.isoSurface ) {
            inst.createISOSurface();
          }
        } else {
          this.canvas.set_state("voxelISOSurface", false);
        }

        this.canvas.needsUpdate = true;
      })
      .setValue( false );

    const ctrlISOUpdate = this.gui.addController('Update ISO Surface', () => {
      const inst = this.getActiveDataCube2();
      if( inst ) {
        inst.createISOSurface();
        ctrlISOSurface.setValue( true );
      } else {
        ctrlISOSurface.setValue( false );
      }
      this.canvas.needsUpdate = true;
    }, {
      folderName : folderName,
      tooltip : { description : "Rebuild that surface from the current volume and range." },
    });

    // show the toggle and its update button on one row
    mergeControllerRows( ctrlISOSurface, ctrlISOUpdate );

  };

  return( ViewerControlCenter );

}

export { registerPresetRaymarchingVoxels };
