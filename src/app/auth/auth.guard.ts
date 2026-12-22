import { Injectable, inject } from '@angular/core';
import { Router, ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { AuthService } from '../core/services/auth.service';

@Injectable({
    providedIn: 'root'
})
export class AuthGuard {
    private router = inject(Router);
    private authService = inject(AuthService);

    canActivate(route: ActivatedRouteSnapshot, state: RouterStateSnapshot): boolean {
        const user = localStorage.getItem('currentUser') || localStorage.getItem('user');

        if (this.authService.hasValidToken() && user) {
            return true;
        }

        // Clear any stale/expired session before redirecting
        this.authService.logout();

        // Store the attempted URL for redirection after login
        this.router.navigate(['/login'], { queryParams: { returnUrl: state.url } });
        return false;
    }
}
