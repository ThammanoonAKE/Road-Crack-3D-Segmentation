"use client";

import { Component, type ReactNode } from "react";

/** Without WebGL a three.js canvas throws: this renders nothing in its place and tells its owner. */
export class CanvasBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
