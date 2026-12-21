import { AppDataSource } from '../data-source';
import { Refuel } from '../entities/Refuel';
import { Vehicle } from '../entities/Vehicle';
import { Maintenance } from '../entities/Maintenance';
import { DriveService } from './drive.service';
import { alertService } from './alert.service';
import { ExternalSyncService } from './external-sync.service';
import fs from 'fs';

export class RefuelService {
    private static get refuelRepository() { return AppDataSource.getRepository(Refuel); }
    private static get vehicleRepository() { return AppDataSource.getRepository(Vehicle); }
    private static get maintenanceRepository() { return AppDataSource.getRepository(Maintenance); }

    static async getAll(role: string, familyId?: number) {
        const query = this.refuelRepository.createQueryBuilder("refuel")
            .leftJoinAndSelect("refuel.vehiculo", "vehicle")
            .leftJoinAndSelect("refuel.conductor", "driver")
            .orderBy("refuel.fecha", "DESC");

        if (role !== 'admin') {
            if (!familyId) return [];
            query.where("vehicle.familyId = :familyId", { familyId });
        }

        return await query.getMany();
    }

    static async create(data: any, file?: any, user?: any) {
        const { role, familyId } = user;
        const sanitizedData = this.sanitize(data, true);

        const vehicle = await this.vehicleRepository.findOneBy({ id: sanitizedData.vehiculoId });
        if (!vehicle) {
            if (file) fs.unlinkSync(file.path);
            throw new Error("Vehicle not found");
        }

        // Security Check
        if (role !== 'admin' && vehicle.familyId !== familyId) {
            if (file) fs.unlinkSync(file.path);
            throw new Error("Forbidden: Vehicle belongs to another family");
        }

        // Handle File Upload
        if (file) {
            const publicUrl = await DriveService.uploadTicket(file.path, vehicle);
            sanitizedData.ticketImageUrl = publicUrl || `uploads/${file.filename}`;
        }

        const newRefuel = this.refuelRepository.create(sanitizedData as any) as any;
        const savedRefuel = await this.refuelRepository.save(newRefuel) as any as Refuel;

        // Sync with GastosFamiliares (Mejora: Mejora de control centralizado)
        ExternalSyncService.syncExpense({
            amount: savedRefuel.costeTotal,
            description: `Repostaje ${vehicle.modelo} (${savedRefuel.litros}L)`,
            category: 'GASOIL / IBI',
            userId: user.id,
            familyId: user.familyId,
            date: savedRefuel.fecha
        }).catch(console.error);

        // Update Mileage
        if (savedRefuel.kilometraje > vehicle.kilometrajeActual) {
            vehicle.kilometrajeActual = savedRefuel.kilometraje;
            await this.vehicleRepository.save(vehicle as any);
        }

        // Alerts (Non-blocking)
        alertService.checkAndSendAlerts(savedRefuel.vehiculoId).catch(console.error);

        return await this.refuelRepository.findOne({
            where: { id: savedRefuel.id },
            relations: ["vehiculo", "conductor"]
        });
    }

    static async update(id: number, data: any, file?: any, user?: any) {
        const { role, familyId } = user;
        const refuel = await this.refuelRepository.findOne({
            where: { id },
            relations: ["vehiculo"]
        });

        if (!refuel) {
            if (file) fs.unlinkSync(file.path);
            throw new Error("Refuel not found");
        }

        // Security Check
        if (role !== 'admin' && refuel.vehiculo.familyId !== familyId) {
            if (file) fs.unlinkSync(file.path);
            throw new Error("Forbidden");
        }

        const sanitizedData = this.sanitize(data, false);

        // If changing vehicle, validate the target vehicle exists and is accessible
        let targetVehicle = refuel.vehiculo;
        if (sanitizedData.vehiculoId && sanitizedData.vehiculoId !== refuel.vehiculoId) {
            const newVehicle = await this.vehicleRepository.findOneBy({ id: sanitizedData.vehiculoId });
            if (!newVehicle) {
                if (file) fs.unlinkSync(file.path);
                throw new Error("Vehicle not found");
            }
            if (role !== 'admin' && newVehicle.familyId !== familyId) {
                if (file) fs.unlinkSync(file.path);
                throw new Error("Forbidden");
            }
            targetVehicle = newVehicle;
        }

        // Handle File Upload
        if (file) {
            const publicUrl = await DriveService.uploadTicket(file.path, targetVehicle);
            sanitizedData.ticketImageUrl = publicUrl || `uploads/${file.filename}`;
        }

        // Build explicit column payload and use SQL UPDATE so TypeORM can never insert a duplicate row
        const updatePayload: Partial<Refuel> = {};
        const allowedFields: (keyof Refuel)[] = [
            'fecha', 'kilometraje', 'litros', 'precioPorLitro', 'costeTotal',
            'proveedor', 'tipoCombustible', 'vehiculoId', 'conductorId', 'ticketImageUrl'
        ];
        for (const field of allowedFields) {
            if (sanitizedData[field] !== undefined) {
                (updatePayload as any)[field] = sanitizedData[field];
            }
        }

        if (Object.keys(updatePayload).length > 0) {
            await this.refuelRepository.update({ id }, updatePayload);
        }

        const savedRefuel = await this.refuelRepository.findOne({
            where: { id },
            relations: ["vehiculo", "conductor"]
        });

        if (!savedRefuel) {
            throw new Error("Refuel not found");
        }

        // Update Vehicle Mileage
        const activeVehicle = await this.vehicleRepository.findOneBy({ id: savedRefuel.vehiculoId });
        if (activeVehicle && savedRefuel.kilometraje > activeVehicle.kilometrajeActual) {
            activeVehicle.kilometrajeActual = savedRefuel.kilometraje;
            await this.vehicleRepository.save(activeVehicle);
        }

        // Alerts
        alertService.checkAndSendAlerts(savedRefuel.vehiculoId).catch(console.error);

        return savedRefuel;
    }

    static async delete(id: number, user?: any) {
        const { role, familyId } = user;
        const refuel = await this.refuelRepository.findOne({
            where: { id },
            relations: ["vehiculo"]
        });

        if (!refuel) throw new Error("Refuel not found");

        if (role !== 'admin' && refuel.vehiculo.familyId !== familyId) {
            throw new Error("Forbidden");
        }

        await this.refuelRepository.remove(refuel);
        return true;
    }

    private static sanitize(data: any, isCreate: boolean = false) {
        const sanitized = { ...data };

        // Remove primary key, timestamps and nested objects that shouldn't be merged/saved
        delete sanitized.id;
        delete sanitized.vehiculo;
        delete sanitized.conductor;
        delete sanitized.ticket; // Remove the file field itself if sent as a normal body field
        delete sanitized.fechaCreacion;
        delete sanitized.fechaActualizacion;
        delete sanitized.created_at;
        delete sanitized.updated_at;

        if (sanitized.vehiculoId !== undefined && sanitized.vehiculoId !== '') {
            sanitized.vehiculoId = parseInt(sanitized.vehiculoId.toString(), 10);
        } else {
            delete sanitized.vehiculoId;
        }
        if (sanitized.kilometraje !== undefined && sanitized.kilometraje !== '') {
            sanitized.kilometraje = parseInt(sanitized.kilometraje.toString(), 10);
        } else {
            delete sanitized.kilometraje;
        }
        if (sanitized.litros !== undefined && sanitized.litros !== '') {
            sanitized.litros = parseFloat(sanitized.litros.toString());
        } else {
            delete sanitized.litros;
        }
        if (sanitized.precioPorLitro !== undefined && sanitized.precioPorLitro !== '') {
            sanitized.precioPorLitro = parseFloat(sanitized.precioPorLitro.toString());
        } else {
            delete sanitized.precioPorLitro;
        }
        if (sanitized.costeTotal !== undefined && sanitized.costeTotal !== '') {
            sanitized.costeTotal = parseFloat(sanitized.costeTotal.toString());
        } else {
            delete sanitized.costeTotal;
        }

        if (sanitized.conductorId !== undefined) {
            if (sanitized.conductorId === null || sanitized.conductorId === 'null' || sanitized.conductorId === 0 || sanitized.conductorId === '0' || sanitized.conductorId === '') {
                sanitized.conductorId = null;
            } else {
                sanitized.conductorId = parseInt(sanitized.conductorId.toString(), 10);
            }
        }

        if (typeof sanitized.fecha === 'string' && sanitized.fecha.trim() !== '') {
            sanitized.fecha = new Date(sanitized.fecha);
        } else if (isCreate && !sanitized.fecha) {
            sanitized.fecha = new Date();
        } else if (!sanitized.fecha) {
            delete sanitized.fecha;
        }

        return sanitized;
    }
}
