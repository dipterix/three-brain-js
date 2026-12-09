/**
 * A dismissable, see-through modal over the viewer: a title, a description,
 * and content made of groups of items.
 *
 * Content is `[{ title, items: [{ keys, label, hint, onClick }] }]`:
 *   - `keys`    (optional) key texts, each shown as a `<kbd>`; without them the
 *               label takes the whole row
 *   - `label`   the item text
 *   - `hint`    (optional) the row's hover text
 *   - `onClick` (optional) `( item, cheatsheet, event ) => {}`; makes the label
 *               clickable. The modal stays open unless the callback hides it.
 *
 * Closes on ×, a click outside the content, or Esc. Esc arrives through the
 * viewer's own keyboard event on `$parent` (see `MouseKeyboard`), so other keys
 * still reach the viewer while the modal is open.
 *
 * @example
 * const cheatsheet = new Cheatsheet({ $parent, title : "Keyboard shortcuts" });
 * cheatsheet.content = [{ title : "Default", items : [
 *   { keys : [ "z", "Z" ], label : "Zoom out / in" }
 * ]}];
 * cheatsheet.show();
 */
class Cheatsheet {

  constructor({ $parent, title = "", description = "", content = [] } = {}) {
    this.$parent = $parent;

    this.$el = document.createElement('div');
    this.$el.classList.add( 'threejs-brain-cheatsheet', 'hidden' );

    const $content = document.createElement('div');
    $content.classList.add( 'threejs-brain-cheatsheet-content' );

    const $header = document.createElement('div');
    $header.classList.add( 'threejs-brain-cheatsheet-header' );
    this.$title = document.createElement('span');
    const $close = document.createElement('button');
    $close.type = 'button';
    $close.innerText = '×';
    $close.setAttribute( 'aria-label', 'Close' );
    $header.append( this.$title, $close );

    this.$description = document.createElement('div');
    this.$description.classList.add( 'threejs-brain-cheatsheet-description' );

    this.$groups = document.createElement('div');
    this.$groups.classList.add( 'threejs-brain-cheatsheet-groups' );

    $content.append( $header, this.$description, this.$groups );
    this.$el.appendChild( $content );

    $close.addEventListener( 'click', () => { this.hide(); });
    this.$el.addEventListener( 'click', ( event ) => {
      if( event.target === this.$el ) { this.hide(); }
    });
    this.$parent.addEventListener( "viewerApp.keyboad.keydown", this._onKeyDown );

    this.title = title;
    this.description = description;
    this.content = content;

    this.$parent.appendChild( this.$el );
  }

  _onKeyDown = ( event ) => {
    if( event.detail.code === "Escape" ) { this.hide(); }
  }

  get title() { return this._title; }
  set title( title ) {
    this._title = title;
    this.$title.innerText = title;
  }

  get description() { return this._description; }
  set description( description ) {
    this._description = description;
    this.$description.innerText = description;
    this.$description.classList.toggle( 'hidden', !description );
  }

  get content() { return this._content; }
  set content( content ) {
    this._content = content;
    this.$groups.replaceChildren();
    content.forEach( group => {
      const $group = document.createElement('section');
      const $groupTitle = document.createElement('h4');
      $groupTitle.innerText = group.title;
      $group.appendChild( $groupTitle );

      group.items.forEach( item => {
        const $row = document.createElement('div');
        $row.classList.add( 'threejs-brain-cheatsheet-row' );
        if( item.hint ) { $row.title = item.hint; }

        if( Array.isArray( item.keys ) && item.keys.length ) {
          const $keys = document.createElement('span');
          item.keys.forEach( key => {
            const $kbd = document.createElement('kbd');
            $kbd.innerText = key;
            $keys.appendChild( $kbd );
          });
          $row.appendChild( $keys );
        }

        let $label;
        if( typeof item.onClick === "function" ) {
          // a button, so it can also be reached with Tab and pressed with Enter
          $label = document.createElement('button');
          $label.type = 'button';
          $label.classList.add( 'threejs-brain-cheatsheet-link' );
          $label.addEventListener( 'click', ( event ) => {
            item.onClick( item, this, event );
          });
        } else {
          $label = document.createElement('span');
        }
        $label.innerText = item.label;
        $row.appendChild( $label );

        $group.appendChild( $row );
      });

      this.$groups.appendChild( $group );
    });
  }

  show() {
    this.$el.classList.remove( 'hidden' );
    return this;
  }

  hide() {
    this.$el.classList.add( 'hidden' );
    return this;
  }

  dispose() {
    this.$parent.removeEventListener( "viewerApp.keyboad.keydown", this._onKeyDown );
    this.$el.remove();
  }

}

export { Cheatsheet };
