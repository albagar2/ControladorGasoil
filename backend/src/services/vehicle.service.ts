import { AppDataSource } from '../data-source';
import { Vehicle } from '../entities/Vehicle';
import { Driver } from '../entities/Driver';
import { alertService } from './alert.service';

export class VehicleService {
    private static get vehicleRepository() { return AppDataSource.getRepository(Vehicle); }
    private static get driverRepository() { return AppDataSource.getRepository(Driver); }

    static async getAll(user: any) {
        const { userId, role, familyId } = user;

        if (role === 'admin') {
            return await this.vehicleRepository.find({ relations: ["propietario", "family"] });
        }

        if (!familyId) {
            return await this.vehicleRepository.find({
                where: { propietarioId: userId },
                relations: ["propietario"]
            });
        }

        return await this.vehicleRepository.find({
            where: { familyId: familyId },
            relations: ["propietario", "family"]
        });
    }

    static async getById(id: number) {
        const vehicle = await this.vehicleRepository.findOne({
            where: { id },
            relations: ["propietario"]
        });
        if (!vehicle) throw new Error("Vehicle not found");
        return vehicle;
    }

    static async create(data: any, user: any) {
        const { userId } = user;
        const driver = await this.driverRepository.findOneBy({ id: userId });
        const sanitizedData = this.sanitize(data, true);

        if (sanitizedData.matricula) {
            sanitizedData.matricula = sanitizedData.matricula.toUpperCase().trim();
            const existing = await this.vehicleRepository.findOneBy({
                matricula: sanitizedData.matricula
            });
            if (existing) {
                throw new Error(`La matrícula ${sanitizedData.matricula} ya está registrada.`);
            }
        }

        if (driver && driver.familyId) {
            sanitizedData.familyId = driver.familyId;
        }
        sanitizedData.propietarioId = sanitizedData.propietarioId || userId;

        const newVehicle = this.vehicleRepository.create(sanitizedData as any);
        const savedVehicle = await this.vehicleRepository.save(newVehicle) as any as Vehicle;

        alertService.checkAndSendAlerts(savedVehicle.id).catch(console.error);

        return savedVehicle;
    }

    static async update(id: number, data: any, user: any) {
        const { role, familyId, userId } = user;
        const vehicle = await this.vehicleRepository.findOneBy({ id });

        if (!vehicle) throw new Error("Vehicle not found");

        if (role !== 'admin' && vehicle.familyId !== familyId && vehicle.propietarioId !== userId) {
            throw new Error("Forbidden: Access denied");
        }

        const sanitizedData = this.sanitize(data, false);
        if (sanitizedData.matricula) {
            sanitizedData.matricula = sanitizedData.matricula.toUpperCase().trim();
        }
        this.vehicleRepository.merge(vehicle, sanitizedData);
        const savedVehicle = await this.vehicleRepository.save(vehicle) as any as Vehicle;

        alertService.checkAndSendAlerts(savedVehicle.id).catch(console.error);

        return savedVehicle;
    }

    static async delete(id: number, user: any) {
        const { role, familyId, userId } = user;
        const vehicle = await this.vehicleRepository.findOneBy({ id });

        if (!vehicle) throw new Error("Vehicle not found");

        if (role !== 'admin' && vehicle.familyId !== familyId && vehicle.propietarioId !== userId) {
            throw new Error("Forbidden");
        }

        await this.vehicleRepository.remove(vehicle);
        return true;
    }

    private static sanitize(data: any, isCreate: boolean = false) {
        const sanitized = { ...data };
        delete sanitized.id;
        delete sanitized.propietario;
        delete sanitized.family;
        delete sanitized.fechaCreacion;
        delete sanitized.fechaActualizacion;
        delete sanitized.created_at;
        delete sanitized.updated_at;

        // PostgreSQL rejects empty strings ("") for enum columns
        const enumFields = ['combustible', 'distintivo', 'seguro_cobertura', 'itv_estado'];
        for (const field of enumFields) {
            if (typeof sanitized[field] === 'string' && sanitized[field].trim() === '') {
                if (isCreate) {
                    delete sanitized[field];
                } else {
                    sanitized[field] = null;
                }
            }
        }

        if (sanitized.propietarioId !== undefined && sanitized.propietarioId !== null && sanitized.propietarioId !== '') {
            sanitized.propietarioId = parseInt(sanitized.propietarioId.toString(), 10);
        } else {
            delete sanitized.propietarioId;
        }
        if (sanitized.kilometrajeActual !== undefined && sanitized.kilometrajeActual !== null && sanitized.kilometrajeActual !== '') {
            sanitized.kilometrajeActual = parseInt(sanitized.kilometrajeActual.toString(), 10);
        }
        if (sanitized.anioMatriculacion !== undefined && sanitized.anioMatriculacion !== null && sanitized.anioMatriculacion !== '') {
            sanitized.anioMatriculacion = parseInt(sanitized.anioMatriculacion.toString(), 10);
        }
        if (sanitized.itv_kilometraje !== undefined && sanitized.itv_kilometraje !== null && sanitized.itv_kilometraje !== '') {
            sanitized.itv_kilometraje = parseInt(sanitized.itv_kilometraje.toString(), 10);
        }

        if (sanitized.itv_fecha_caducidad === '') {
            sanitized.itv_fecha_caducidad = null;
        } else if (sanitized.itv_fecha_caducidad) {
            sanitized.itv_fecha_caducidad = new Date(sanitized.itv_fecha_caducidad);
        }

        if (sanitized.seguro_fecha_vencimiento === '') {
            sanitized.seguro_fecha_vencimiento = null;
        } else if (sanitized.seguro_fecha_vencimiento) {
            sanitized.seguro_fecha_vencimiento = new Date(sanitized.seguro_fecha_vencimiento);
        }

        if (sanitized.seguro_precio === '' || sanitized.seguro_precio === null) {
            sanitized.seguro_precio = null;
        } else if (sanitized.seguro_precio !== undefined) {
            sanitized.seguro_precio = parseFloat(sanitized.seguro_precio.toString());
        }

        return sanitized;
    }
}
