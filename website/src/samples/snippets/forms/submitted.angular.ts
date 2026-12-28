import { Component, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EpdfForm } from '@embedpdf/angular/form';
import { sendAnswers } from './api';

@Component({ selector: 'app-submit-answers', template: '' })
export class SubmitAnswers {
  constructor() {
    inject(EpdfForm)
      .submitted$.pipe(takeUntilDestroyed())
      .subscribe(({ entries }) => sendAnswers(entries)); // to your own server
  }
}
