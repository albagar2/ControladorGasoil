import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError } from 'rxjs/operators';
import { throwError } from 'rxjs';
import { AuthService } from '../core/services/auth.service';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
    const authService = inject(AuthService);
    const router = inject(Router);
    const isAuthEndpoint = req.url.includes('/auth/login') || req.url.includes('/auth/register');

    let cloned = req;
    const token = authService.getToken();
    if (token && !isAuthEndpoint) {
        cloned = req.clone({
            setHeaders: {
                Authorization: `Bearer ${token}`
            }
        });
    }

    return next(cloned).pipe(
        catchError((error: HttpErrorResponse) => {
            if (error.status === 401 && !isAuthEndpoint) {
                // Token has expired or is invalid
                authService.logout();
                if (!router.url.startsWith('/login')) {
                    router.navigate(['/login']);
                }
            }
            return throwError(() => error);
        })
    );
};
