/**
 * A dismissable, see-through modal over the viewer: a title, a description
 * (text, or a DOM node such as a line with a checkbox), and content made of
 * groups of items.
 *
 * Content is `[{ title, items: [{ keys, label, description, hint, onClick }] }]`:
 *   - `title`   the group heading: text, or a DOM node (a checkbox)
 *   - `keys`    (optional) key texts, each shown as a `<kbd>`. An empty list
 *               leaves the key column empty, so the label lines up with the
 *               labels of rows with keys; without `keys` the label takes the
 *               whole row
 *   - `label`   the item text
 *   - `description` (optional) text shown under the label, keeping its line
 *               breaks and indents
 *   - `hint`    (optional) the row's hover text
 *   - `onClick` (optional) `( item, cheatsheet, event ) => {}`; makes the label
 *               clickable. The modal stays open unless the callback hides it.
 *   - `element` (optional) a DOM node to show as the whole row, in place of
 *               keys and label (a checkbox, a link)
 *
 * Closes with its close button. With `easyClose` (the default) it also closes
 * on a click outside the content or Esc; without it, only the close button
 * closes it, as in a form whose ticks a stray click must not lose. Esc arrives
 * through the viewer's own keyboard event on `$parent` (see `MouseKeyboard`),
 * so other keys still reach the viewer while the modal is open.
 *
 * @example
 * const cheatsheet = new Cheatsheet({ $parent, title : "Keyboard shortcuts" });
 * cheatsheet.content = [{ title : "Default", items : [
 *   { keys : [ "z", "Z" ], label : "Zoom out / in" }
 * ]}];
 * cheatsheet.show();
 */
class Cheatsheet {

  constructor({ $parent, title = "", description = "", content = [], easyClose = true } = {}) {
    this.$parent = $parent;
    this.easyClose = easyClose;

    this.$el = document.createElement('div');
    this.$el.classList.add( 'threejs-brain-cheatsheet', 'hidden' );

    const $content = document.createElement('div');
    $content.classList.add( 'threejs-brain-cheatsheet-content' );

    const $header = document.createElement('div');
    $header.classList.add( 'threejs-brain-cheatsheet-header' );
    this.$title = document.createElement('span');
    const $close = document.createElement('button');
    $close.type = 'button';
    $close.innerText = '\u00d7';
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
      if( this.easyClose && event.target === this.$el ) { this.hide(); }
    });
    this.$parent.addEventListener( "viewerApp.keyboad.keydown", this._onKeyDown );

    this.title = title;
    this.description = description;
    this.content = content;

    this.$parent.appendChild( this.$el );
  }

  _onKeyDown = ( event ) => {
    if( this.easyClose && event.detail.code === "Escape" ) { this.hide(); }
  }

  get title() { return this._title; }
  set title( title ) {
    this._title = title;
    this.$title.innerText = title;
  }

  get description() { return this._description; }
  set description( description ) {
    this._description = description;
    if( description instanceof Node ) {
      this.$description.replaceChildren( description );
    } else {
      this.$description.innerText = description;
    }
    this.$description.classList.toggle( 'hidden', !description );
  }

  get content() { return this._content; }
  set content( content ) {
    this._content = content;
    this.$groups.replaceChildren();
    content.forEach( group => {
      const $group = document.createElement('section');
      const $groupTitle = document.createElement('h4');
      if( group.title instanceof Node ) {
        $groupTitle.appendChild( group.title );
      } else {
        $groupTitle.innerText = group.title;
      }
      $group.appendChild( $groupTitle );

      group.items.forEach( item => {
        const $row = document.createElement('div');
        $row.classList.add( 'threejs-brain-cheatsheet-row' );
        if( item.hint ) { $row.title = item.hint; }

        if( item.element ) {
          $row.appendChild( item.element );
          $group.appendChild( $row );
          return;
        }

        if( Array.isArray( item.keys ) ) {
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

        // the label and its description share one cell, so a row keeps its two
        // columns, and a row without keys still spans the whole row
        const $text = document.createElement('div');
        $text.appendChild( $label );
        if( item.description ) {
          const $description = document.createElement('div');
          $description.classList.add( 'threejs-brain-cheatsheet-item-description' );
          $description.textContent = item.description;
          $text.appendChild( $description );
        }
        $row.appendChild( $text );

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
