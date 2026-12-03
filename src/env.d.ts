declare module 'occt-import-js' {
  type StepMesh = { name: string; color?: [number, number, number]; attributes: { position: { array: number[] } }; index: { array: number[] } };
  const occt: (o?: { locateFile: () => string }) => Promise<{ ReadStepFile(data: Uint8Array, params: null): { success: boolean; meshes: StepMesh[] } }>;
  export default occt;
}
