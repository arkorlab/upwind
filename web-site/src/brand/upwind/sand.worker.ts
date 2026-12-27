import { paintPiece, type Piece, type Surface } from './pieces.ts';

/** One canvas's sand, asked for by its number and answered with its pixels. */
export interface SandRequest extends Omit<Surface, 'pixels'> {
  readonly id: number;
  readonly piece: Piece;
  readonly width: number;
  readonly height: number;
}

export interface SandReply {
  readonly id: number;
  readonly buffer: ArrayBuffer;
}

/** The part of a worker's own scope used here, which the DOM's types do not have. */
interface WorkerScope {
  onmessage: ((event: MessageEvent<SandRequest>) => void) | null;
  postMessage: (message: SandReply, transfer: Transferable[]) => void;
}

const scope = globalThis as unknown as WorkerScope;

scope.onmessage = ({ data: { id, piece, width, height, ...surface } }) => {
  const buffer = new ArrayBuffer(width * height * 4);
  paintPiece(piece, { ...surface, pixels: { data: new Uint32Array(buffer), width, height } });
  scope.postMessage({ id, buffer }, [buffer]);
};
