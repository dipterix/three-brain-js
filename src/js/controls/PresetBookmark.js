import { CONSTANTS } from '../core/constants.js';
import { Cheatsheet } from '../core/Cheatsheet.js';
import { ControllerBookmarkPlugin } from '../plugins/ControllerBookmarkPlugin.js';
import { copyToClipboard } from '../utility/copyToClipboard.js';

// "Bookmark Settings": saves the settings someone changed, and the camera view
// if they want it, as a browser bookmark. Clicking the bookmark on any
// threeBrain page applies them again (see `ControllerBookmarkPlugin`).

// panel rows that run an action rather than hold a setting
const NOT_SETTINGS = [ "Paste to Set State", "Record" ];

// Settings of one subject, place or moment: listed when they changed, but not
// ticked, since a bookmark is mostly meant for any subject
const UNTICKED = [
  "Subject", "Coronal (P - A)", "Axial (I - S)", "Sagittal (L - R)",
  "Crosshair ScanRAS", "Crosshair tkrRAS", "Affine MNI152", "Time", "Play/Pause",
];

const DEFAULT_NAME = "Unnamed RAVE Viewer Settings";

// a label with a checkbox in front, for the dialog rows
function checkboxRow( text, checked, onChange ) {
  const $row = document.createElement( "label" );
  $row.classList.add( "threejs-brain-bookmark-check" );
  const $box = document.createElement( "input" );
  $box.type = "checkbox";
  $box.checked = checked;
  $box.addEventListener( "change", () => { onChange( $box.checked ); });
  const $text = document.createElement( "span" );
  $text.innerText = text;
  $row.append( $box, $text );
  return $row;
}

// the panel folders a controller sits in, the top one first
function folderPath( c ) {
  return c._folder._fullPaths.length ? c._folder._fullPaths : [ "Default" ];
}

// whether a controller sits in the folder at `path`, or in one inside it
function inFolder( c, path ) {
  const cPath = folderPath( c );
  return path.every(( title, i ) => cPath[ i ] === title );
}

function registerPresetBookmark( ViewerControlCenter ) {

  ViewerControlCenter.prototype.addPreset_bookmark = function() {
    const folderName = CONSTANTS.FOLDERS[ 'bookmark' ];

    // the controllers a bookmark can hold
    const settingControllers = () => this.gui.controllersRecursive().filter(( c ) => {
      return !c._isFunction && !c._isGraph && !c._localOnly && !c._disabled &&
        !NOT_SETTINGS.includes( c._name );
    });

    // Values once the viewer finished loading, R's `controllers` and
    // `custom_javascript` included: the dialog ticks what changed since
    const loaded = {};
    this._onBookmarkBaseline = () => {
      settingControllers().forEach(( c ) => {
        loaded[ c._name ] = JSON.stringify( c.save() );
      });
    };
    this.app.$wrapper.addEventListener( "viewerApp.updateData.end", this._onBookmarkBaseline );

    const isChanged = ( c ) => {
      return c._name in loaded && loaded[ c._name ] !== JSON.stringify( c.save() );
    };

    const dialog = new Cheatsheet({
      $parent     : this.canvas.$el,
      title       : "Bookmark settings",
      description : "Tick the settings to keep, then drag the link to your bookmarks bar. " +
        "Clicking the bookmark on any threeBrain page applies them again.",
      // a stray click must not lose the ticks: only the close button closes it
      easyClose   : false,
    });
    this.bookmarkDialog = dialog;

    // what this opening of the dialog holds
    const ticked = new Map();   // controller name -> ticked
    let shown = [];             // the controllers listed
    let showAll = false;
    let withCamera = false;
    let cameraState;

    // the boxes listed, which `syncChecks` keeps in step with the above
    const rowBoxes = new Map(); // controller name -> its box
    let folderBoxes = [];       // { path, $box } per folder heading

    // ---- the "Bookmark" group, built once and placed again on every render
    const $name = document.createElement( "input" );
    $name.type = "text";
    $name.value = DEFAULT_NAME;
    $name.classList.add( "threejs-brain-bookmark-name" );
    const $nameRow = document.createElement( "label" );
    $nameRow.classList.add( "threejs-brain-bookmark-field" );
    const $nameLabel = document.createElement( "span" );
    $nameLabel.innerText = "Name";
    $nameRow.append( $nameLabel, $name );

    const $link = document.createElement( "a" );
    $link.classList.add( "threejs-brain-bookmark-link" );
    $link.title = "Drag this to your bookmarks bar";
    // clicking would only apply the settings this viewer already has
    $link.addEventListener( "click", ( event ) => { event.preventDefault(); });

    const $dragHint = document.createElement( "span" );
    $dragHint.classList.add( "threejs-brain-bookmark-hint" );
    $dragHint.innerText = "Drag it to your bookmarks bar, or";

    const $copy = document.createElement( "button" );
    $copy.type = "button";
    $copy.innerText = "Copy link";
    $copy.title = "Copy the bookmark's address, to paste into a new bookmark by hand";
    $copy.classList.add( "threejs-brain-bookmark-copy" );
    $copy.addEventListener( "click", () => {
      copyToClipboard( $link.href );
      $copy.innerText = "Copied";
      setTimeout(() => { $copy.innerText = "Copy link"; }, 1500 );
    });

    const $nothingChanged = document.createElement( "span" );
    $nothingChanged.classList.add( "threejs-brain-bookmark-hint" );
    $nothingChanged.innerText = "Nothing changed since the viewer loaded.";

    const updateLinkName = () => {
      $link.innerText = $name.value.trim() || DEFAULT_NAME;
    };
    $name.addEventListener( "input", updateLinkName );

    const updateLink = () => {
      const controllers = {};
      shown.forEach(( c ) => {
        if( ticked.get( c._name ) ) { controllers[ c._name ] = c.save(); }
      });
      const state = { controllers };
      if( withCamera ) { state.camera = cameraState; }

      // The link stays visible with nothing ticked, so the drag hint always
      // points at it; dragging it then saves a bookmark that does nothing
      const empty = !Object.keys( controllers ).length && !withCamera;
      $copy.disabled = empty;
      $link.href = "javascript:" +
        encodeURIComponent( new ControllerBookmarkPlugin( state ).getBookmarkScript() );
      updateLinkName();
    };

    // the camera is not a panel control; it is listed with "Camera Position"
    const $camera = checkboxRow( "Camera view (direction, zoom)", false, ( checked ) => {
      withCamera = checked;
      syncChecks();
      updateLink();
    });

    // A folder's box is ticked when all its rows are, and half ticked when
    // some are. "Default" holds the camera row too.
    const syncChecks = () => {
      rowBoxes.forEach(( $box, name ) => { $box.checked = ticked.get( name ) ?? false; });
      $camera.querySelector( "input" ).checked = withCamera;
      folderBoxes.forEach(({ path, $box }) => {
        const states = shown.filter(( c ) => inFolder( c, path ))
          .map(( c ) => ticked.get( c._name ) ?? false );
        if( path.join( ">" ) === "Default" ) { states.push( withCamera ); }
        const n = states.filter( Boolean ).length;
        // unchecked while half ticked, so a click ticks them all
        $box.checked = n > 0 && n === states.length;
        $box.indeterminate = n > 0 && n < states.length;
      });
    };

    // a folder heading whose box ticks or unticks every row listed under it
    const folderBox = ( path ) => {
      const $row = checkboxRow( path[ path.length - 1 ], false, ( checked ) => {
        shown.forEach(( c ) => {
          if( inFolder( c, path ) ) { ticked.set( c._name, checked ); }
        });
        if( path.join( ">" ) === "Default" ) { withCamera = checked; }
        syncChecks();
        updateLink();
      });
      $row.classList.add( "threejs-brain-bookmark-folder" );
      folderBoxes.push({ path, $box : $row.querySelector( "input" ) });
      return $row;
    };

    const $showAll = checkboxRow( "Show all settings", false, ( checked ) => {
      showAll = checked;
      render();
    });

    const render = () => {
      rowBoxes.clear();
      folderBoxes = [];

      // one group per top panel folder, in the panel's order
      const groups = new Map();
      this.gui.folders.forEach(( folder ) => { groups.set( folder._title, [] ); });
      if( !groups.has( "Default" ) ) { groups.set( "Default", [] ); }
      groups.get( "Default" ).push({ element : $camera });

      let anyChanged = false;
      shown = settingControllers().filter(( c ) => {
        const changed = isChanged( c );
        anyChanged = anyChanged || changed;
        return changed || showAll;
      });

      // `controllersRecursive` lists a folder's own controllers before those
      // of its subfolders, so each subfolder's rows follow its one heading
      let previous = [];
      shown.forEach(( c ) => {
        const path = folderPath( c );
        if( !groups.has( path[ 0 ] ) ) { groups.set( path[ 0 ], [] ); }
        const items = groups.get( path[ 0 ] );

        // a heading for each subfolder this row is the first of
        let common = 0;
        while( common < path.length && path[ common ] === previous[ common ] ) { common++; }
        for( let depth = Math.max( common, 1 ); depth < path.length; depth++ ) {
          const $folder = folderBox( path.slice( 0, depth + 1 ) );
          $folder.style.setProperty( "--depth", depth - 1 );
          items.push({ element : $folder });
        }
        previous = path;

        const value = c.save();
        let text;
        if( typeof value === "number" ) {
          text = `${ +value.toFixed( 3 ) }`;
        } else if( value && typeof value === "object" ) {
          text = "min" in value ? `${ value.min } to ${ value.max }` : JSON.stringify( value );
        } else {
          text = value === "" ? "(empty)" : `${ value }`;
        }
        const $row = checkboxRow( `${ c._name }: ${ text }`, ticked.get( c._name ) ?? false, ( checked ) => {
          ticked.set( c._name, checked );
          syncChecks();
          updateLink();
        });
        $row.style.setProperty( "--depth", path.length - 1 );
        rowBoxes.set( c._name, $row.querySelector( "input" ) );
        items.push({ element : $row });
      });

      const bookmarkItems = [
        { element : $nameRow },
        { element : $link },
        { element : $dragHint },
        { element : $copy },
        { element : $showAll },
      ];
      if( !anyChanged && !showAll ) { bookmarkItems.push({ element : $nothingChanged }); }

      const content = [{ title : "Bookmark", items : bookmarkItems }];
      groups.forEach(( items, title ) => {
        if( items.length ) { content.push({ title : folderBox([ title ]), items }); }
      });
      dialog.content = content;
      syncChecks();
      updateLink();
    };

    this.gui.addController( "Bookmark Settings", () => {
      ticked.clear();
      settingControllers().forEach(( c ) => {
        ticked.set( c._name, isChanged( c ) && !UNTICKED.includes( c._name ) );
      });
      showAll = false;
      $showAll.querySelector( "input" ).checked = false;
      withCamera = false;
      // a copy: `getState()` hands out vectors it reuses
      cameraState = JSON.parse( JSON.stringify( this.canvas.mainCamera.getState() ) );
      render();
      dialog.show();
    }, {
      folderName : folderName,
      tooltip    : "Save the settings you changed as a browser bookmark. " +
        "Clicking it on any threeBrain page applies them again.",
    });
  };

  return( ViewerControlCenter );
}

export { registerPresetBookmark };
