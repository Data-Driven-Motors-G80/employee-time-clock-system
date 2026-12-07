import * as real from "firebase/firestore";
import * as demo from "./demoStore.js";

/** True when running against the in-memory demo store instead of Firestore. */
export const DEMO_MODE = process.env.DEMO_MODE === "true";

export const collection = (DEMO_MODE ? demo.demoCollection : real.collection) as typeof real.collection;
export const doc = (DEMO_MODE ? demo.demoDoc : real.doc) as typeof real.doc;
export const getDoc = (DEMO_MODE ? demo.demoGetDoc : real.getDoc) as typeof real.getDoc;
export const getDocs = (DEMO_MODE ? demo.demoGetDocs : real.getDocs) as typeof real.getDocs;
export const setDoc = (DEMO_MODE ? demo.demoSetDoc : real.setDoc) as typeof real.setDoc;
export const updateDoc = (DEMO_MODE ? demo.demoUpdateDoc : real.updateDoc) as typeof real.updateDoc;
export const deleteDoc = (DEMO_MODE ? demo.demoDeleteDoc : real.deleteDoc) as typeof real.deleteDoc;
export const getDocFromServer = (DEMO_MODE ? demo.demoGetDoc : real.getDocFromServer) as typeof real.getDocFromServer;
export const deleteField = (DEMO_MODE ? demo.demoDeleteField : real.deleteField) as typeof real.deleteField;
