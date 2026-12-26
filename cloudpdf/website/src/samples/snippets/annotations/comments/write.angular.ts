import { Component, ElementRef, afterRenderEffect, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EpdfComments, type AnnotationRef } from '@embedpdf/angular/annotation';

@Component({
  selector: 'app-comment-box',
  template: `
    @if (note(); as ref) {
      <input #box placeholder="Add a comment…" (keydown.enter)="send(ref, box.value)" />
    }
  `,
})
export class CommentBox {
  private readonly comments = inject(EpdfComments);
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');
  protected readonly note = signal<AnnotationRef | null>(null);

  constructor() {
    this.comments.textRequested$
      .pipe(takeUntilDestroyed())
      .subscribe(({ ref }) => this.note.set(ref));
    afterRenderEffect(() => {
      const box = this.box()?.nativeElement;
      if (!box || !this.note()) return;
      box.value = '';
      box.focus();
    });
  }

  protected send(ref: AnnotationRef, text: string) {
    this.comments.setText(ref, text);
    this.note.set(null);
  }
}
