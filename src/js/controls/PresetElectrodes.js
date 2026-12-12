import { is_electrode } from '../geometry/electrode.js';
import { to_array } from '../utils.js';
import { CONSTANTS } from '../core/constants.js';
import { set_visibility } from '../utils.js';

// 13. electrode visibility, highlight, groups
// 14. electrode mapping
// 16. Highlight selected electrodes and info

function registerPresetElectrodes( ViewerControlCenter ){

  ViewerControlCenter.prototype.updateElectrodeVisibility = function( visibleString ){
    if( typeof visibleString !== "string" ) {
      const controller = this.gui.getController( 'Visibility', CONSTANTS.FOLDERS[ 'electrode-style' ]);
      if( controller.isfake ) { return; }
      visibleString = controller.getValue();
    }

    this.enablePlayback( false );
    this.canvas.set_state('electrode_visibility', visibleString );

    // this.fire_change({ 'electrode_visibility' : visibleString });
    this.broadcast();
    this.canvas.needsUpdate = true;
    return(true);
  };

  ViewerControlCenter.prototype.updateElectrodeText = function(args){
    if(typeof args !== "object" || !args) { return; }

    let change_scale = false, scale = 0,
        change_type = false, labelType = "None";

    if(typeof args.scale === "number" && args.scale > 0) {
      change_scale = true;
      scale = args.scale;
    }
    if( typeof args.labelType === "string" ) {
      change_type = true;
      labelType = args.labelType;
    }

    if(!change_scale && !change_type) { return; }

    const visible = labelType !== "None";

    // render electrode colors by subjects
    this.canvas.subject_codes.forEach((subject_code, ii) => {
      to_array( this.canvas.electrodes.get( subject_code ) ).forEach((e) => {
        if(e.isMesh && e.userData.instance && e.userData.instance.isElectrode ) {
          if( change_type ) {
            e.userData.instance.setLabelDisplayType( labelType );
            e.userData.instance.setLabelVisible( visible );
          }
          if( change_scale ) {
            e.userData.instance.setLabelScale ( scale )
          }
        }
      });
    });

    const electrode_label = this.canvas.get_state('electrode_label', {});

    if( change_scale ) {
      electrode_label.scale = scale;
    }
    if( change_type ) {
      electrode_label.labelType = labelType;
      electrode_label.visible = visible;
    }
    this.canvas.set_state('electrode_label', electrode_label);

    // this.fire_change({ 'electrode_label' : electrode_label });
    this.broadcast();
    this.canvas.needsUpdate = true;
    return(true);
  };

  ViewerControlCenter.prototype.addPreset_electrodes = function(){
    const folderName = CONSTANTS.FOLDERS[ 'electrode-style' ];
    const showInactives = this.settings.show_inactive_electrodes;
    const visibleChoices = ['all visible', 'threshold only', 'hide inactives', 'hidden'];
    const initialSelection = showInactives? 'all visible': 'hide inactives';

    const controllerElectrodeVisiblility = this.gui
      .addController( 'Visibility', initialSelection,
                      { args : visibleChoices, folderName : folderName } )
      .onChange(( v ) => {
        this.updateElectrodeVisibility( v );
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    controllerElectrodeVisiblility.setValue( initialSelection );
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_ELEC_VISIBILITY,
      shiftKey  : false,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_ELEC_VISIBILITY,
        name    : 'Visibility',
        folderName : folderName,
        description : [
          "Choose which contacts are shown:",
          "  - 'all visible': all of them",
          "  - 'threshold only': hide those outside the threshold",
          "  - 'hide inactives': also hide those without data",
          "  - 'hidden': none",
        ].join("\n"),
      },
      callback  : ( event ) => {
        let selectedIndex = ( visibleChoices.indexOf( controllerElectrodeVisiblility.getValue() ) + 1) % visibleChoices.length;
        if( selectedIndex >= 0 ){
          controllerElectrodeVisiblility.setValue( visibleChoices[ selectedIndex ] );
        }
      }
    });

    const elecShapeOptions = ['prototype+sphere', 'prototype', 'contact-only'];
    const elecShapeCtrl =  this.gui
      .addController( 'Electrode Shape', initialSelection,
                      { args : elecShapeOptions, folderName : folderName } )
      .onChange(( v ) => {
        this.canvas.set_state( 'electrode_representation', v );
        this.broadcast();
        this.canvas.needsUpdate = true;
      })
      .setValue( 'prototype+sphere' );
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_ELEC_SHAPE,
      shiftKey  : true,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_ELEC_SHAPE,
        name    : 'Electrode Shape',
        folderName : folderName,
        description : [
          "Change how electrode models (such as an sEEG shaft) are shown:",
          "  - 'prototype+sphere': the model and its contacts",
          "  - 'prototype': the model only",
          "  - 'contact-only': the contacts only",
        ].join("\n"),
      },
      callback  : ( event ) => {
        let selectedIndex = ( elecShapeOptions.indexOf( elecShapeCtrl.getValue() ) + 1) % elecShapeOptions.length;
        if( selectedIndex >= 0 ){
          elecShapeCtrl.setValue( elecShapeOptions[ selectedIndex ] );
        }
      }
    });

    this.gui
      .addController( 'Prototype Cutoff', 70, {
        folderName : folderName,
        tooltip : {
          description : "Draw each electrode model only up to this length, so long leads do not " +
            "clutter the view; 0 draws the whole model.",
        },
      } )
      .min(0).max(500).step(1)
      .onChange(( v ) => {
        this.canvas.set_state( 'electrode_prototype_length_cutoff', v );
        this.broadcast();
        this.canvas.needsUpdate = true;
      })
      .setValue(70);

    // the insulation between a prototype's contacts; its lead past the last
    // contact is drawn at most 0.4 and never more opaque than this
    this.gui
      .addController( 'Insulation Opacity', 0.78, {
        folderName : folderName,
        tooltip : {
          description : "Opacity of an electrode model's insulation, the shaft between its " +
            "contacts.",
        },
      } )
      .min( 0 ).max( 1 ).decimals( 2 )
      .onChange(( v ) => {
        this.canvas.set_state( 'electrode_insulation_opacity', v );
        this.broadcast();
        this.canvas.needsUpdate = true;
      })
      .setValue( 0.78 );

    this.canvas.set_state("outline_state", "auto");
    const outlineOptions = ["auto", "on", "active only", "off"];
    const controllerElectrodeOutline = this.gui.addController( 'Outlines', "auto",
                      { args : outlineOptions, folderName : folderName } )
      .onChange(( v ) => {
        this.canvas.set_state("outline_state", v);
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_ELEC_OUTLINE,
      shiftKey  : false,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_ELEC_OUTLINE,
        name    : 'Outlines',
        folderName : folderName,
        description : [
          "Draw outlines around the contacts:",
          "  - 'auto': when the surfaces are see-through",
          "  - 'on': always",
          "  - 'active only': on contacts with data",
          "  - 'off': never",
        ].join("\n"),
      },
      callback  : ( event ) => {
        let selectedIndex = ( outlineOptions.indexOf( controllerElectrodeOutline.getValue() ) + 1) % outlineOptions.length;
        if( selectedIndex >= 0 ){
          controllerElectrodeOutline.setValue( outlineOptions[ selectedIndex ] );
        }
      }
    });

    const translucentOptions = ["contact-only", "none", "contact+outline"];
    const controllerElectrodeTranslucent = this.gui.addController( 'Translucent', "contact+outline",
                      {
                        args : translucentOptions, folderName : folderName,
                        tooltip : {
                          description : [
                            "Whether surfaces in front hide the contacts:",
                            "  - 'contact+outline': they hide the contacts and their outlines",
                            "  - 'contact-only': they hide the contacts; the outlines show through",
                            "  - 'none': the contacts show through the surfaces",
                          ].join("\n"),
                        },
                      } )
      .onChange(( v ) => {
        switch ( v ) {
          case "none":
            this.canvas.set_state("electrode_translucent", 0);
            break;
          case "contact+outline":
            this.canvas.set_state("electrode_translucent", 2);
            break;
          default:
            this.canvas.set_state("electrode_translucent", 1);
        }
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_ELEC_TRANSLUCENT,
      shiftKey  : false,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_ELEC_TRANSLUCENT,
        name    : 'Translucent',
        folderName : folderName,
      },
      callback  : ( event ) => {
        let selectedIndex = ( translucentOptions.indexOf( controllerElectrodeTranslucent.getValue() ) + 1) % translucentOptions.length;
        if( selectedIndex >= 0 ){
          controllerElectrodeTranslucent.setValue( translucentOptions[ selectedIndex ] );
        }
      }
    });

    this.canvas.set_state('electrode_label', { scale : 2, visible : false, labelType : "None" });
    this.gui
      .addController('Text Scale', 1.5, {
        folderName : folderName,
        tooltip : { description : "Size of the contact labels (Electrode Text)." },
      })
      .min( 1 ).max( 6 ).decimals( 1 )
      .onChange((v) => {
        this.updateElectrodeText({ scale : v });
        this.broadcast();
      });

    const electrodeTextOptions = ['None', 'channel_numbers', 'label_prefix', 'device_name'];
    const controllerElectrodeText = this.gui
      .addController('Electrode Text', 'None', { args : electrodeTextOptions, folderName : folderName })
      .onChange((v) => {
        this.updateElectrodeText({ labelType : v });
        this.broadcast();
      });
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_TOGGLE_ELEC_LABEL_VISIBILITY,
      shiftKey  : true,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_TOGGLE_ELEC_LABEL_VISIBILITY,
        name    : 'Electrode Text',
        folderName : folderName,
        description : [
          "Change the text next to each contact:",
          "  - 'None': no text",
          "  - 'channel_numbers': channel numbers",
          "  - 'label_prefix': label prefixes",
          "  - 'device_name': device names",
        ].join("\n"),
      },
      callback  : ( event ) => {
        const currentIndex = electrodeTextOptions.indexOf( controllerElectrodeText.getValue() );
        const nextIndex = ( currentIndex + 1 ) % electrodeTextOptions.length;
        controllerElectrodeText.setValue( electrodeTextOptions[ nextIndex ] );
      }
    });

    // Backtick is shared with localization's "Register from Crosshair"; each
    // binding acts only on its own `backtickIntent`, and an unset intent is ours
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_SNAP_NEAREST_CLICKABLE,
      shiftKey  : false,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      // also covers the Shift+` rewind binding below
      tooltip   : {
        key        : CONSTANTS.TOOLTIPS.KEY_SNAP_NEAREST_CLICKABLE,
        name       : 'Snap crosshair to nearest electrode / rewind',
        folderName : folderName,
        description : "Move the crosshair to the nearest contact and select it; ~ moves " +
          "the crosshair back. In localization mode, the backtick key adds a " +
          "contact instead.",
      },
      callback  : ( event ) => {
        const intent = this.canvas.get_state( "backtickIntent", "snap-nearest-clickable" );
        if( intent !== "snap-nearest-clickable" ) { return; }
        this.canvas.snapCrosshairToNearestClickable();
      }
    });

    this.bindKeyboard({
      codes     : CONSTANTS.KEY_SNAP_NEAREST_CLICKABLE,
      shiftKey  : true,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      callback  : ( event ) => {
        const intent = this.canvas.get_state( "backtickIntent", "snap-nearest-clickable" );
        if( intent !== "snap-nearest-clickable" ) { return; }
        this.canvas.rewindCrosshair();
      }
    });

  };

  ViewerControlCenter.prototype.addPreset_map_template = function(){

    let surfaceTypeChoices = this.canvas.getAllSurfaceTypes().cortical;
    if( !Array.isArray( surfaceTypeChoices ) || surfaceTypeChoices.length === 0 ){
      surfaceTypeChoices = ["pial"];
    }
    surfaceTypeChoices = surfaceTypeChoices.filter(x => CONSTANTS.FREESURFER_SURFACE_TYPES.includes(x))
    surfaceTypeChoices.unshift("auto");

    const folderName = CONSTANTS.FOLDERS[ 'electrode-mapping' ];
    const controllerMapElectrodes = this.gui
      .addController('Map Electrodes', false, {
        folderName : folderName,
        tooltip : {
          description : "Move the contacts from each subject's brain onto the template brain " +
            "shown.",
        },
      })
      .onChange((v) => {
        this.canvas.switch_subject( '/', { 'map_template': v });
        if( v ){
          this.gui.showControllers( [
            'Surface Mapping' , 'Volume Mapping',
            'Target Surface', 'Projection Threshold'
          ] , folderName );
        } else {
          this.gui.hideControllers( [
            'Surface Mapping' , 'Volume Mapping',
            'Target Surface', 'Projection Threshold'
          ], folderName );
        }
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    this.gui.addController('Surface Mapping', 'sphere.reg',
                            {
                              args : ['sphere.reg', 'mni305', 'mni305+shift', 'mni305.affine', 'no mapping'], folderName : folderName,
                              tooltip : {
                                description : "How contacts on the brain surface are moved to " +
                                  "the template: by the folds of the cortex ('sphere.reg') or by " +
                                  "MNI305 coordinates (the 'mni305' choices).",
                              },
                            })
      .onChange((v) => {
        this.canvas.switch_subject( '/', { 'map_type_surface': v });
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    this.gui.addController('Volume Mapping', 'mni305',
                            {
                              args : ['mni305', 'mni305.affine+fix.target', 'mni305.affine', 'sphere.reg', 'no mapping'], folderName : folderName,
                              tooltip : {
                                description : "How the other contacts, inside the brain, are " +
                                  "moved to the template, usually by MNI305 coordinates.",
                              },
                            })
      .onChange((v) => {
        this.canvas.switch_subject( '/', { 'map_type_volume': v });
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    this.gui.addController('Projection Threshold', 30, {
      folderName : folderName,
      tooltip : {
        description : "With 'sphere.reg', electrode models farther than this from the surface " +
          "are mapped by MNI305 coordinates instead; the top of the slider maps them all by " +
          "'sphere.reg'.",
      },
    })
      .min(0).max(30).step(0.1)
      .onChange((v) => {
        this.canvas.set_state( 'electrodeProjectionThreshold' , v );
        this.canvas.switch_subject( '/' );
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    this.canvas.set_state( 'electrodeProjectionThreshold' , 30 );

    this.gui.addController('Target Surface', 'auto',
                            {
                              args : surfaceTypeChoices, folderName : folderName,
                              tooltip : {
                                description : "Which template surface the surface contacts are " +
                                  "placed on; 'auto' follows Surface Type.",
                              },
                            })
      .onChange((v) => {
        this.canvas.set_state( 'map_surface_target' , v );
        this.canvas.switch_subject( '/' );
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    // hide mapping options
    this.gui.hideControllers( [ 'Surface Mapping', 'Volume Mapping', 'Target Surface', 'Projection Threshold' ] , folderName );

    // need to check if this is multiple subject case
    if( this.canvas.shared_data.get( ".multiple_subjects" ) ){
      // Do mapping by default
      controllerMapElectrodes.setValue( true );
      // and open gui
      // this.gui.openFolder( folderName );
    }

  };

  ViewerControlCenter.prototype.addPreset_display_highlights = function(){
    const folderName = CONSTANTS.FOLDERS['highlight-selection'] || 'Data Visualization';

    this.gui.addController('Highlight Box', true, {
      folderName : folderName,
      tooltip : { description : "Draw a box around the selected object." },
    })
      .onChange((v) => {
        this.canvas.set_state( 'highlight_disabled', !v );
        this.canvas.focusObject( this.canvas.object_chosen );
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    this.gui.addController('Info Text', true, {
      folderName : folderName,
      tooltip : {
        description : "Show details of the selected object, such as its name and value, on the " +
          "viewer.",
      },
    })
      .onChange((v) => {
        this.canvas.set_state( 'info_text_disabled', !v );
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
  };

  return( ViewerControlCenter );

}

export { registerPresetElectrodes };
