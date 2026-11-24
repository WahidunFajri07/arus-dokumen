export type DeleteTarget = {type:'batch';batchId:string} | {type:'records';ids:string[]} | {type:'all'};
export const DELETE_CONFIRMATION = 'HAPUS';
