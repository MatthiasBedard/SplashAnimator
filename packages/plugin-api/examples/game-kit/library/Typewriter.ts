/**
 * Shows text in a text field a few letters at a time, as game dialogue does. A press of the action
 * shows the rest at once; the next press goes on.
 *
 * ```ts
 * const talk = new Typewriter(dialogText);
 * await talk.say('Welcome to the island.');
 * await talk.say('Watch out for the crabs!');
 * gotoAndPlay('level1');
 * ```
 */
export class Typewriter {
  private skip: (() => void) | null = null;

  /** `field` is a dynamic text field on the stage. */
  constructor(public field: TextField, public lettersPerSecond = 40, public action = 'fire') {}

  /** Shows `text` letter by letter. Resolves once all of it shows. */
  type(text: string): Promise<void> {
    this.skip?.();
    return new Promise((done) => {
      let shown = 0;
      const finish = () => {
        unlisten();
        this.skip = null;
        this.field.text = text;
        done();
      };
      const unlisten = stage.on('update', (event) => {
        shown += event.delta * this.lettersPerSecond;
        if (shown >= text.length) finish();
        else this.field.text = text.slice(0, Math.floor(shown));
      });
      this.skip = finish;
    });
  }

  /** Shows the rest of the text at once. */
  finish(): void {
    this.skip?.();
  }

  /** Types `text`, then waits for a press of the action. A press while it types shows the rest. */
  async say(text: string): Promise<void> {
    const typing = this.type(text);
    const early = stage.on('update', () => {
      if (Input.pressed(this.action)) this.finish();
    });
    await typing;
    early();
    // A press counts once: the one that showed the rest does not also go on.
    await new Promise<void>((done) => {
      const off = stage.on('update', () => {
        if (Input.pressed(this.action)) {
          off();
          done();
        }
      });
    });
  }
}
