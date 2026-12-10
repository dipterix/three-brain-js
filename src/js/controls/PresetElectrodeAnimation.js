import { get_or_default } from '../utils.js';
import { asArray } from '../utility/asArray.js';
import { CONSTANTS } from '../core/constants.js';
import { set_visibility } from '../utils.js';
import { testColorString } from '../utility/color.js';

// 15. animation, play/pause, speed, clips...

const CanvasState = CONSTANTS.CANVAS_RENDER_STATE;

// "a,b" -> numbers; a leading `x` (spaces allowed) marks multiples
function parseNumbers( text ) {
  let s = `${ text ?? "" }`.trim();
  const relative = /^x/i.test( s );
  if( relative ) { s = s.slice( 1 ); }
  const numbers = s.split( ',' ).map( x => parseFloat( x ) ).filter( x => !isNaN( x ) );
  return { numbers, relative };
}

// `Radius Range`, read as `Display Range` is: one number v means -|v|,|v|;
// blank or 0 means the variable's own range (null)
function parseRadiusRange( text ) {
  const v = parseNumbers( text ).numbers;
  if( v.length === 0 || ( v.length === 1 && v[0] === 0 ) ) { return null; }
  if( v.length === 1 ) { return [ -Math.abs( v[0] ), Math.abs( v[0] ) ]; }
  return [ v[0], v[1] ];
}

// `Radius Ratio`: radii in mm at the two range ends, or multiples of each
// contact's own radius with a leading `x`; one number sizes every contact
// alike, blank keeps their radii (null)
function parseRadiusRatio( text ) {
  const { numbers, relative } = parseNumbers( text );
  if( numbers.length === 0 ) { return { ratio : null, relative : false }; }
  return { ratio : [ numbers[0], numbers[ numbers.length > 1 ? 1 : 0 ] ], relative : relative };
}

function registerPresetElectrodeAnimation( ViewerControlCenter ){


  ViewerControlCenter.prototype.changeAnimClip = function( clipName ){

    const cmap = this.canvas.switchColorMap( clipName );

    // this.canavs.switch_media( clipName );
    this.canvas.threebrain_instances.forEach( (inst) => {
      if( inst && typeof inst.switchTrack === "function" ) {
        inst.switchTrack( clipName );
      }
    });

    // time range is updated
    // this.canvas.updateTimeRange();
    this.ctrlAnimTime.min( this.animParameters.min ).max( this.animParameters.max )
      // .onChange(v => { this.canvas.needsUpdate = true; });

    // update video playback speed FIXME?
    // const playbackSpeed = this.ctrlAnimSpeed.getValue() || 1;

    if( !cmap ){
      this.ctrlLegendVisible.setValue( false );
      this.ctrlRenderTimestamp.setValue( false );
      this.ctrlDisplayRange.setValue( "" );
      if( clipName === '[None]' ){
        this.canvas.electrodes.forEach((_d) => {
          for( let _kk in _d ){
            // _d[ _kk ].visible = true;
            set_visibility( _d[ _kk ], true );
          }
        });
      }
    } else {

      this.animParameters.time = this.animParameters.min;
      this.ctrlLegendVisible.setValue( true );

      // If inactive electrodes are hidden, re-calculate visibility
      this.updateElectrodeVisibility();
      // reset color-range
      if( cmap.isContinuous ) {
        this.ctrlDisplayRange.setValue( `${cmap.minV.toPrecision(4)},${cmap.maxV.toPrecision(4)}` );
        this.ctrlDisplayRange.show();
      } else {
        this.ctrlDisplayRange.setValue( "" );
        this.ctrlDisplayRange.hide();
      }
      this.canvas.needsUpdate = true;
    }
  }

  /**
   * Redraws the "Display Data (Graph)" row from the electrode the user last
   * clicked, and hides it when there is nothing meaningful to plot: no focused
   * electrode, a discrete colormap, or a track with a single time point.
   *
   * The series is the electrode's stored keyframes for the displayed variable,
   * which is the same data the animation colors by. On a multi-contact
   * electrode it is the focused contact's; focusing another contact redraws it.
   */
  ViewerControlCenter.prototype.updateElectrodeActivityGraph = function(){
    const graph = this.ctrlClipGraph;
    if( !graph || graph.isfake ) { return; }

    // `updateFocusedInstance( undefined )` only lowers the flag; it leaves the
    // previous instance in place, so the flag is what says there is a selection
    if( !this.animParameters.hasObjectFocused ) { return graph.hide(); }
    const instance = this.animParameters.objectFocused.instance;
    if( !instance || !instance.isElectrode ) { return graph.hide(); }

    const variableName = this.canvas.get_state( 'display_variable', "[None]" );
    if( variableName === "[None]" ) { return graph.hide(); }

    const keyFrames = instance.animationKeyFrames ?
      instance.animationKeyFrames[ variableName ] : undefined;
    if( !Array.isArray( keyFrames ) || keyFrames.length < 2 ) { return graph.hide(); }

    // only a continuous colormap has a value axis worth plotting
    const colorMap = this.canvas.switchColorMap( variableName, false );
    if( !colorMap || !colorMap.isContinuous ) { return graph.hide(); }

    // A multi-contact electrode stores one value per contact at each time, in
    // contact order (the order `updateColors` paints them). Plot the focused
    // contact; a sphere electrode has a single contact, at index 0.
    const contact = Math.max( instance.state.focusedContact, 0 );
    const times = keyFrames.map( frame => frame[0] );
    const values = keyFrames.map( frame =>
      Array.isArray( frame[1] ) ? frame[1][ contact ] : frame[1] );

    graph.setData( values, times );
    if( !graph.hasData ) { return graph.hide(); }

    graph.setValue( this.animParameters.time );
    // graph.name( `${ instance.label ?? 'Electrode' } - ${ variableName }` );
    return graph.show();
  }

  /**
   * `Radius Value` choices: `[None]` and every continuous variable, since only
   * values on a scale can map onto radii.
   */
  ViewerControlCenter.prototype.radiusVariableNames = function(){
    const names = [ '[None]' ];
    this.canvas.colorMaps.forEach( ( cmap, name ) => {
      if( cmap.isContinuous && !name.startsWith( '[' ) ) { names.push( name ); }
    });
    return names;
  }

  ViewerControlCenter.prototype.addPreset_animation = function(){

    // Check if animation is needed
    // if( asArray( this.settings.color_maps ).length === 0 ){ return; }

    const controllerData = this.animParameters.object;

    // Animation is needed
    const step = 0.001,
          folderName = CONSTANTS.FOLDERS[ 'animation' ];

    let cnames = Object.keys( this.settings.color_maps ),
        names = ['[None]'],
        initial = this.settings.default_colormap;

    // Make sure the initial value exists, and [None] is included in the option
    cnames.forEach(n => {
      if( n === 'Subject' && cnames.includes('[Subject]') ){
        return;
      }
      names.push( n );
    });
    this.animClipNames = names;

    if( !initial || !names.includes( initial ) || initial.startsWith('[') ){
      initial = undefined;
      names.forEach((_n) => {
        if( !initial && !_n.startsWith('[') ){
          initial = _n;
        }
      });
    }

    if( !initial ){
      initial = '[None]';
    }

    // Defines when clip name is changed (variable changed)

    this.ctrlClipName = this.gui
      .addController(
        'Display Data', initial,
        {
          folderName : folderName, args : names ,
          object : this.animParameters.object,
        })
      .onChange((v) => {
        if( !this.animClipNames.includes(v) ) { return; }
        this.changeAnimClip( v );
        this.canvas.set_state('display_variable', v);
        // after `set_state`, so the plot reads the variable that is now shown
        this.updateElectrodeActivityGraph();
        // this.fire_change({ 'clip_name' : v, 'display_data' : v });
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    this.ctrlClipName._allChoices = this.animClipNames;

    // The activity of the electrode the user last clicked, over the recording's
    // own time axis. Hidden until there is something to draw: it needs a
    // focused electrode, a continuous colormap, and more than one time point.
    this.ctrlClipGraph = this.gui
      .addLineGraph( 'Display Data (Graph)', {
        folderName : folderName,
        tooltip : {
          description : "The selected contact's data over time; the line marks the current time.",
        },
      } )
      .hide();

    this.updateElectrodeActivityGraph();

    this._onInstanceChosenUpdateGraph = (event) => {
      this.updateElectrodeActivityGraph();
    };
    this.canvas.$el.addEventListener( "viewerApp.canvas.newObjectFocused", this._onInstanceChosenUpdateGraph );

    this.ctrlDisplayRange = this.gui
      .addController(
        'Display Range', '',
        {
          folderName : folderName , object : this.animParameters.object,
          tooltip : {
            description : "Values at the two ends of the color map, such as -10, 10; blank uses " +
              "the range of the data.",
          },
        })
      .onChange((v) => {

        const dataName = this.ctrlClipName.getValue();
        const cmap = this.canvas.switchColorMap( dataName, false );

        if( !cmap || !cmap.isContinuous ) { return; }

        let ss = v;
        v = v.split(',').map(x => {
          return( parseFloat(x) );
        }).filter(x => {
          return( !isNaN(x) );
        });


        if( v.length > 0 && !(v.length === 1 && v[0] === 0) ){
          let v1 = v[0], v2 = Math.abs(v[0]);
          if( v.length == 1 ){
            v1 = -v2;
          }else{
            v2 = v[1];
          }
          cmap.setMin( v1 );
          cmap.setMax( v2 );
        } else {
          cmap.resetMin();
          cmap.resetMax();
        }
        this.canvas.threebrain_instances.forEach( (inst) => {
          if( inst && typeof inst.updateDataRange === "function" ) {
            inst.updateDataRange( dataName );
          }
        });

        this.broadcast();
        this.canvas.needsUpdate = true;

      });

    this.ctrlDataThreshold = this.gui
      .addController(
        'Threshold Data', '[None]',
        { folderName : folderName, args : names , object : this.animParameters.object })
      .onChange((v) => {
        const cmap = this.canvas.colorMaps.get(v);
        if(!cmap){
          // this is not a value we can refer to
          this.ctrlThresholdRange.setValue('');
          this.canvas.set_state('threshold_active', false);
          return;
        }

        const previous_type = this.canvas.get_state('threshold_type');
        const previous_value = this.canvas.get_state('threshold_type');

        // set flags to canvas
        this.canvas.set_state('threshold_active', true);
        this.canvas.set_state('threshold_variable', v);

        if( cmap.isContinuous ){
          this.canvas.set_state('threshold_type', 'continuous');
          this.gui.showControllers( 'Threshold Method', folderName );

          if( previous_type !== 'continuous' ){
            this.ctrlThresholdRange.setValue( this.__threshold_values_continuous || '' );
          }

        }else{
          // '' means no threshold
          this.canvas.set_state('threshold_type', 'discrete');
          this.ctrlThresholdRange.setValue( cmap.keys.join('|') );
          this.gui.hideControllers( 'Threshold Method' , folderName);
        }
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    this.ctrlThresholdRange = this.gui
      .addController(
        'Threshold Range', '',
        {
          folderName : folderName , object : this.animParameters.object,
          tooltip : {
            description : "The values that pass the threshold: numbers for continuous data (see " +
              "Threshold Method), or names separated by | for categories.",
          },
        })
      .onChange((v) => {
        const is_continuous = this.canvas.get_state( 'threshold_type', 'discrete') == 'continuous';
        v = `${ v }`;
        let candidates = v.split(/[\|,]/).map((x) => { return(x.trim()); });

        if(is_continuous){
          candidates = candidates.map(x => { return(parseFloat(x)); })
                                 .filter(x => { return(!isNaN(x)); });
          /*
          candidates = candidates.map((x) => {
            let s = Array.from(x).map((s) => {
              return( '0123456789.,-eE~'.indexOf(s) === -1 ? '' : s );
            }).join('').split(/[,~]/);
            if( s.length === 2 ){
              s[0] = parseFloat( s[0] );
              s[1] = parseFloat( s[1] );
            }else{
              return([]);
            }
            if( isNaN( s[0] ) || isNaN( s[1] ) ){
              return([]);
            }
            return(s);
          });
          */
          this.__threshold_values_continuous = v;
        }
        // set flag

        this.canvas.set_state('threshold_values', candidates);
        this.broadcast();
        this.canvas.needsUpdate = true;
      });


    this.gui
      .addController(
        'Threshold Method', '|v| >= T1',
        {
          folderName : folderName, args : CONSTANTS.THRESHOLD_OPERATORS,
          tooltip : {
            description : "How Threshold Range applies to continuous data, such as |v| >= T1 or " +
              "v in [T1, T2].",
          },
        })
      .onChange((v) => {
        const isContinuous = this.canvas.get_state( 'threshold_type', 'discrete') == 'continuous';
        if( isContinuous ){
          const op = CONSTANTS.THRESHOLD_OPERATORS.indexOf(v);
          if( op > -1 ){
            this.canvas.set_state('threshold_method', op);
            this.broadcast();
            this.canvas.needsUpdate = true;
          }
        }else{
          // ignores discrete data
        }
      });
    this.canvas.set_state('threshold_method', 2);

    // Add keyboard shortcut
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_SYNC_THRESHOLD,
      shiftKey  : false,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_SYNC_THRESHOLD,
        name    : 'Threshold Data',
        folderName : folderName,
        description : "Threshold by the data on display: contacts outside Threshold Range" +
          " lose their color.",
      },
      callback  : () => {
        const currentThresholdRange = this.ctrlThresholdRange.getValue();
        this.ctrlDataThreshold.setValue( this.ctrlClipName.getValue() );
        this.ctrlThresholdRange.setValue( currentThresholdRange );
      }
    });


    this.gui
      .addController(
        'Additional Data', '[None]',
        {
          folderName : folderName, args : names ,
          object : this.animParameters.object,
          tooltip : {
            description : "Another data to list, with its value, in the selected contact's " +
              "information.",
          } })
      .onChange( (v) => {
        if( !names.includes(v) ) { return; }
        this.canvas.set_state('additional_display_variable', v);
        // this.fire_change({ 'clip_name' : v, 'display_data' : v });
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    // Contact sizes from a continuous variable; see `ViewerCanvas.setElectrodeRadius`
    this.ctrlRadiusVariable = this.gui
      .addController(
        'Radius Value', '[None]',
        {
          folderName : folderName, args : this.radiusVariableNames(),
          tooltip : { description : "Continuous variable that sets the contact radius" }
        })
      .onChange((v) => {
        if( !this.ctrlRadiusVariable._allChoices.includes(v) ) { return; }
        const config = this.canvas.setElectrodeRadius({ variable : v, range : null });
        if( config.range ) {
          this.ctrlRadiusRange
            .setValue( `${ config.range[0].toPrecision(4) },${ config.range[1].toPrecision(4) }` )
            .show();
          this.ctrlRadiusRatio.show();
        } else {
          this.ctrlRadiusRange.setValue( "" ).hide();
          this.ctrlRadiusRatio.hide();
        }
        this.broadcast();
        this.canvas.needsUpdate = true;
      });
    this.ctrlRadiusVariable._allChoices = this.radiusVariableNames();

    this.ctrlRadiusRange = this.gui
      .addController(
        'Radius Range', '',
        {
          folderName : folderName,
          tooltip : { description : "Values mapped to the two radii, as min,max; blank uses the variable's range" }
        })
      .onChange((v) => {
        this.canvas.setElectrodeRadius({ range : parseRadiusRange( v ) });
        this.broadcast();
        this.canvas.needsUpdate = true;
      })
      .hide();

    this.ctrlRadiusRatio = this.gui
      .addController(
        'Radius Ratio', '',
        {
          folderName : folderName,
          tooltip : { description : "Radii in mm at the two ends of the range, e.g. 0.1,2: the middle value gets the middle radius, log-spaced on each side; x0.5,2 for multiples of each contact's radius; blank keeps the radius" }
        })
      .onChange((v) => {
        this.canvas.setElectrodeRadius( parseRadiusRatio( v ) );
        this.broadcast();
        this.canvas.needsUpdate = true;
      })
      .hide();

    // the panel starts without sizing, and so do the electrodes
    this.canvas.setElectrodeRadius({ variable : '[None]', ratio : null, relative : false });

    this.gui
      .addController(
        'Inactive Color', '#c2c2c2',
        {
          isColor: true,
          folderName : folderName,
          tooltip : { description : "Color of contacts that have no value to show." }
        })
      .onChange( (v) => {
        v = testColorString(v);
        if( !v ) { return; }
        this.canvas.set_state( 'inactiveElectrodeColor', v );
        // this.fire_change({ 'clip_name' : v, 'display_data' : v });
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    this.ctrlAnimPlay = this.gui
      .addController(
        'Play/Pause', false,
        {
          folderName : folderName,
          object : this.animParameters.object,
        })
      .onChange(v => {
        if(v){
          this.canvas.setRenderFlag( CanvasState.Animate, "|", "Controller [Play/Pause]" );
          // this.canvas._renderFlag = this.canvas._renderFlag | CanvasState.Animate;
          this.canvas.animParameters.start();
        }else{
          this.canvas.setRenderFlag( CanvasState.Animate ^ CanvasState.Mask, "&", "Controller [Play/Pause]" );
          // this.canvas._renderFlag = this.canvas._renderFlag & (CanvasState.Animate ^ CanvasState.Mask);
          this.canvas.animParameters.stop();
        }
        this.broadcast();
      });


    this.ctrlAnimSpeed = this.gui
      .addController(
        'Speed', 1,
        {
          args : {
            'x 0.01' : 0.01,
            'x 0.05' : 0.05,
            'x 0.1' : 0.1,
            'x 0.2': 0.2,
            'x 0.5': 0.5,
            'x 1': 1,
            'x 2':2,
            'x 5':5
          },
          folderName : folderName,
          object : this.animParameters.object,
          tooltip : { description : "How fast the time series plays." }
        }
      );

    this.ctrlAnimTime = this.gui
      .addController( 'Time', this.animParameters.min,
                      {
                        folderName : folderName, object : this.animParameters.object,
                        tooltip : {
                          description : "The time shown; drag to move through the data.",
                        },
                      })
      .min( this.animParameters.min )
      .max( this.animParameters.max )
      .step( step ).decimals( 3 ).onChange((v) => {
        // trap: the object already links this.animParameters.object.Time to the controller
        // so now animParameters.time is updated. However, we need to trigger the dispatcher
        // this will need to set animParameters.time again
        this.animParameters.time = v;
        this.canvas.needsUpdate = true;
      });

    // Add keyboard shortcut
    this.bindKeyboard({
      codes     : CONSTANTS.KEY_TOGGLE_ANIMATION,
      shiftKey  : false,
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_TOGGLE_ANIMATION,
        name    : 'Play/Pause',
        folderName : folderName,
        description : "Play or pause the time series.",
      },
      callback  : () => {
        const isPlaying = this.ctrlAnimPlay.getValue();
        this.ctrlAnimPlay.setValue( !isPlaying );
      }
    });

    this.bindKeyboard({
      codes     : CONSTANTS.KEY_CYCLE_ANIMATION,
      // shiftKey  : can be true or false
      ctrlKey   : false,
      altKey    : false,
      metaKey   : false,
      tooltip   : {
        key     : CONSTANTS.TOOLTIPS.KEY_CYCLE_ANIMATION,
        name    : 'Display Data',
        folderName : folderName,
        description : "Show the next (d) or previous (D) data on the contacts.",
      },
      callback  : ( event ) => {
        const names = this.animClipNames;
        if( event.shiftKey ) {
          let current_idx = names.indexOf( this.ctrlClipName.getValue() ) - 1;
          if( current_idx < 0 ){ current_idx += names.length; }
          if( current_idx >= 0 ){
            this.ctrlClipName.setValue( names[ current_idx ] );
          }
        } else {
          let current_idx = (names.indexOf( this.ctrlClipName.getValue() ) + 1) % names.length;
          if( current_idx >= 0 ){
            this.ctrlClipName.setValue( names[ current_idx ] );
          }
        }
      }
    });

    this.canvas.video_canvas._mode = "muted";
    this.canvas.video_canvas.muted = true;
    this.gui
      .addController(
        'Video Mode', "muted", {
          folderName: folderName, args : ["hidden", "muted", "normal"],
          tooltip : {
            description : [
              "How to show the video that plays along with the data, if there is one:",
              "  - 'hidden': do not show it",
              "  - 'muted': show it without sound",
              "  - 'normal': show it with sound",
            ].join("\n"),
          }
        })
      .onChange((v) => {
        if( v === undefined || v === "hidden" ){
          this.canvas.video_canvas._mode = "hidden"
        } else {
          this.canvas.video_canvas._mode = v;
          if( v === "muted" ){
            this.canvas.video_canvas.muted = true;
          } else {
            this.canvas.video_canvas.muted = false;
          }
        }
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    this.ctrlLegendVisible = this.gui
      .addController(
        'Show Legend', true,
        {
          folderName: folderName, object : this.animParameters.object,
          tooltip : { description : "Show or hide the color legend." },
        })
      .onChange((v) => {
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    this.ctrlRenderTimestamp = this.gui
      .addController(
        'Show Time', true,
        {
          folderName: folderName, object : this.animParameters.object,
          tooltip : { description : "Show or hide the current time on the viewer." },
        })
      .onChange((v) => {
        // this.fire_change({ 'render_timestamp' : v });
        this.broadcast();
        this.canvas.needsUpdate = true;
      });

    // enable animation
    this.animParameters.exists = true;
    this.ctrlLegendVisible.setValue( this.settings.show_legend );
    this.ctrlRenderTimestamp.setValue( this.settings.render_timestamp || false );
    this.ctrlClipName.setValue( initial );
    this.gui.openFolder( folderName, false );

  }

  return( ViewerControlCenter );

}

export { registerPresetElectrodeAnimation };
