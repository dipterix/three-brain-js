import { BookmarkPlugin } from '../core/ViewerAppPlugin.js';

/**
 * A bookmark of control panel settings, and optionally of the camera view.
 *
 * `state`:
 *   - `controllers`: `{ name : value }`, the form R's `controllers = list(...)`
 *     takes;
 *   - `camera` (optional): what `mainCamera.getState()` returned.
 *
 * It applies once, when bound, and then disposes itself: a bookmark changes the
 * viewer when someone clicks it, and never again by itself. A viewer that is
 * still loading gets the settings once its control panel is built.
 *
 * @example
 * new threeBrain.Plugins.ControllerBookmarkPlugin({
 *   controllers : { "View Layout" : "2x2 (ITKSnap style)" }
 * }).bindApp( app );
 */
class ControllerBookmarkPlugin extends BookmarkPlugin {

  constructor( state = {} ) {
    super( state );
    this.isControllerBookmarkPlugin = true;
  }

  bindApp( app ) {
    super.bindApp( app );
    if( app.controllerGUI ) {
      this._apply();
    } else {
      app.$wrapper.addEventListener( "viewerApp.updateData.end", this._apply, { once : true } );
    }
  }

  _apply = () => {
    const app = this.app;
    if( !app || !app.controllerGUI ) { return; }
    const gui = app.controllerGUI;

    // A choice this viewer does not offer (a surface type another subject has)
    // is left out. Unknown names go through: `setFromDictionary` renames the old
    // ones and skips the rest.
    const saved = this.state.controllers ?? {};
    const controllers = {};
    for( let name in saved ) {
      const value = saved[ name ];
      const controller = gui.getController( name );
      if(
        !controller.isfake && controller._isSelector &&
        !controller._values?.includes( value ) && !controller._names?.includes( value )
      ) {
        console.debug( `[ControllerBookmarkPlugin] ${ name }: this viewer has no choice "${ value }".` );
        continue;
      }
      controllers[ name ] = value;
    }
    gui.setFromDictionary( controllers );

    if( this.state.camera ) {
      app.canvas.mainCamera.setState( this.state.camera );
    }
    app.canvas.needsUpdate = true;

    this.dispose();
  }

  dispose() {
    if( this.app ) {
      this.app.$wrapper.removeEventListener( "viewerApp.updateData.end", this._apply );
    }
    super.dispose();
  }

}

export { ControllerBookmarkPlugin };
