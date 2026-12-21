export interface RadioSerialQueue {
  resetSerial(): void;
}

// Radio flow serials restart at 1 for each chapter/checkpoint stream (Prologue -> Suffolk -> Piave).
// Detects a backwards serial and opens a fresh serial window on the queue instead of letting the
// queue drop every line of the new stream as stale.
export class RadioSerialGate {
  private last: number | null = null;

  prepare(queue: RadioSerialQueue, serial?: number): void {
    if (serial === undefined) return;
    if (this.last !== null && serial <= this.last) {
      queue.resetSerial();
    }
    this.last = serial;
  }

  reset(): void {
    this.last = null;
  }
}
