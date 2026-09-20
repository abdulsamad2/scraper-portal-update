'use server';

import dbConnect from '@/lib/dbConnect';
import { ConsecutiveGroup } from '@/models/seatModel'; // Assuming models are aliased to @/models
import { Event } from '@/models/eventModel'; // Assuming models are aliased to @/models
import { UpdateQuery } from 'mongoose';
import { deleteInventoryBatchFromSync } from './csvActions';
import { EVENUE_GROUPS_COLLECTION, EVENUE_SOURCE, TICKETMASTER_SOURCE } from '@/lib/evenue';
import { TELECHARGE_GROUPS_COLLECTION, TELECHARGE_SOURCE } from '@/lib/telecharge';
import { ATG_GROUPS_COLLECTION, ATG_SOURCE } from '@/lib/atg';
import { TICKETSCOM_GROUPS_COLLECTION, TICKETSCOM_SOURCE } from '@/lib/ticketscom';

/**
 * Creates a new consecutive seat group.
 * @param {object} groupData - The data for the new group.
 * @returns {Promise<object>} The created group object or an error object.
 */
export async function createConsecutiveGroup(groupData: {
  section: string;
  row: string;
  mapping_id: string;
  event_name: string;
  venue_name: string;
  eventId: string;
  inventory: {
    quantity: number;
    seats: string[];
  };
}) {
  await dbConnect();
  try {
    const newGroup = new ConsecutiveGroup(groupData);
    const savedGroup = await newGroup.save();
    return JSON.parse(JSON.stringify(savedGroup));
  } catch (error: unknown) {
    console.error('Error creating consecutive group:', error);
    return { error: error instanceof Error ? error.message : 'Failed to create consecutive group' };
  }
}

/**
 * Retrieves all consecutive groups with pagination and optimization.
 * @param {number} limit - Optional limit for number of results
 * @param {number} skip - Optional number of results to skip
 * @returns {Promise<Array<object>>} An array of group objects or an error object.
 */
export async function getAllConsecutiveGroups(limit?: number, skip?: number) {
  await dbConnect();
  try {
    let query = ConsecutiveGroup.find({});
    
    // Add lean() for better performance - returns plain JS objects instead of Mongoose documents
    query = query.lean();
    
    // Add pagination if provided
    if (skip !== undefined) {
      query = query.skip(skip);
    }
    // Set default limit to 100 if not provided
    const resultLimit = limit !== undefined ? limit : 100;
    query = query.limit(resultLimit);
    
    const groups = await query;
    return JSON.parse(JSON.stringify(groups));
  } catch (error: unknown) {
    console.error('Error fetching all consecutive groups:', error);
    return { error: error instanceof Error ? error.message : 'Failed to fetch consecutive groups' };
  }
}

/**
 * Retrieves a single consecutive group by its ID.
 * @param {string} groupId - The ID of the group to retrieve.
 * @returns {Promise<object|null>} The group object or null if not found, or an error object.
 */
export async function getConsecutiveGroupById(groupId: string) {
  await dbConnect();
  try {
    const group = await ConsecutiveGroup.findById(groupId);
    if (!group) {
      return null;
    }
    return JSON.parse(JSON.stringify(group));
  } catch (error: Error | unknown) {
    console.error('Error fetching consecutive group by ID:', error);
    return { error:'Failed to fetch consecutive group' };
  }
}

/**
 * Updates an existing consecutive group.
 * @param {string} groupId - The ID of the group to update.
 * @param {object} updateData - An object containing the fields to update.
 * @returns {Promise<object|null>} The updated group object or null if not found, or an error object.
 */
export async function updateConsecutiveGroup(groupId: string, updateData: UpdateQuery<typeof ConsecutiveGroup> | undefined) {
  await dbConnect();
  try {
    const updatedGroup = await ConsecutiveGroup.findByIdAndUpdate(groupId, updateData, {
      new: true,
      runValidators: true,
    });
    if (!updatedGroup) {
      return null;
    }
    return JSON.parse(JSON.stringify(updatedGroup));
  } catch (error: unknown) {
    console.error('Error updating consecutive group:', error);
    return { error: error instanceof Error ? error.message : 'Failed to update consecutive group' };
  }
}

/**
 * Deletes a consecutive group by its ID.
 * @param {string} groupId - The ID of the group to delete.
 * @returns {Promise<object>} A success message or an error object.
 */
export async function deleteConsecutiveGroup(groupId: string) {
  await dbConnect();
  try {
    const deletedGroup = await ConsecutiveGroup.findByIdAndDelete(groupId);
    if (!deletedGroup) {
      return { message: 'Consecutive group not found', success: false };
    }
    return { message: 'Consecutive group deleted successfully', success: true, deletedGroup: JSON.parse(JSON.stringify(deletedGroup)) };
  } catch (error: unknown) {
    console.error('Error deleting consecutive group:', error);
    return { error: error instanceof Error ? error.message : 'Failed to delete consecutive group', success: false };
  }
}

/**
 * Retrieves consecutive groups by eventId.
 * @param {string} eventId - The eventId to filter groups by.
 * @returns {Promise<Array<object>>} An array of group objects or an error object.
 */
export async function getConsecutiveGroupsByEventId(eventId: string) {
  await dbConnect();
  try {
    // Spans every scraper's collection — an eventId belongs to whichever owns it.
    const groups = await ConsecutiveGroup.aggregate([
      { $match: { eventId } },
      { $unionWith: { coll: EVENUE_GROUPS_COLLECTION, pipeline: [{ $match: { eventId } }] } },
      { $unionWith: { coll: TELECHARGE_GROUPS_COLLECTION, pipeline: [{ $match: { eventId } }] } },
      { $unionWith: { coll: ATG_GROUPS_COLLECTION, pipeline: [{ $match: { eventId } }] } },
      { $unionWith: { coll: TICKETSCOM_GROUPS_COLLECTION, pipeline: [{ $match: { eventId } }] } },
    ]);
    return JSON.parse(JSON.stringify(groups));
  } catch (error: unknown) {
    console.error('Error fetching consecutive groups by eventId:', error);
    return { error: error instanceof Error ? error.message : 'Failed to fetch groups for event' };
  }
}

/**
 * Retrieves consecutive groups with pagination and optional search.
 */
interface FilterOptions {
  event?: string;
  mapping?: string;
  section?: string;
  row?: string;
  /** 'evenue' | 'telecharge' | 'atg' | 'ticketscom' | 'ticketmaster' — which scraper produced the row. */
  source?: string;
}

export async function getConsecutiveGroupsPaginated(
  limit: number = 50, 
  page: number = 1, 
  searchTerm: string = '',
  filters?: FilterOptions
) {
  await dbConnect();
  try {
    const query: Record<string, unknown> = {};
    const conditions: Record<string, unknown>[] = [];
    
    // Handle general search term
    if (searchTerm) {
      const regex = new RegExp(searchTerm, 'i');
      const orConditions: Record<string, unknown>[] = [
        { section: regex },
        { row: regex },
        { mapping_id: regex },
        { event_name: regex },
        { venue_name: regex },
      ];

      // Handle inventory ID search - check if searchTerm is numeric
      const numericSearchTerm = parseInt(searchTerm, 10);
      if (!isNaN(numericSearchTerm)) {
        // Exact match for numeric inventory ID
        orConditions.push({ 'inventory.inventoryId': numericSearchTerm });
      } else if (searchTerm.match(/^\d+/)) {
        // Partial numeric match - convert inventory ID to string for regex
        orConditions.push({
          $expr: {
            $regexMatch: {
              input: { $toString: "$inventory.inventoryId" },
              regex: searchTerm,
              options: "i"
            }
          }
        });
      }

      conditions.push({ $or: orConditions });
    }
    
    // Handle specific filters
    if (filters) {
      if (filters.event) {
        const regex = new RegExp(filters.event, 'i');
        conditions.push({ event_name: regex });
      }
      if (filters.mapping) {
        const regex = new RegExp(filters.mapping, 'i');
        conditions.push({ mapping_id: regex });
      }
      if (filters.section) {
        const regex = new RegExp(filters.section, 'i');
        conditions.push({ section: regex });
      }
      if (filters.row) {
        const regex = new RegExp(filters.row, 'i');
        conditions.push({ row: regex });
      }
      // Which scraper produced the row. eVenue stamps `source: "evenue"` on
      // every document; Ticketmaster rows predate the field and simply do not
      // carry it, so "ticketmaster" has to mean "not evenue" rather than an
      // equality match. Without this an operator hunting eVenue inventory has
      // to already know a mapping_id to search for — 436 eVenue rows sit among
      // half a million Ticketmaster ones and never surface on their own.
      if (filters.source === EVENUE_SOURCE) {
        conditions.push({ source: EVENUE_SOURCE });
      } else if (filters.source === TELECHARGE_SOURCE) {
        conditions.push({ source: TELECHARGE_SOURCE });
      } else if (filters.source === ATG_SOURCE) {
        conditions.push({ source: ATG_SOURCE });
      } else if (filters.source === TICKETSCOM_SOURCE) {
        conditions.push({ source: TICKETSCOM_SOURCE });
      } else if (filters.source === TICKETMASTER_SOURCE) {
        conditions.push({ source: { $nin: [EVENUE_SOURCE, TELECHARGE_SOURCE, ATG_SOURCE, TICKETSCOM_SOURCE] } });
      }
    }
    
    // Combine all conditions
    if (conditions.length > 0) {
      query.$and = conditions;
    }
    // eVenue inventory lives in its own collection, one per scraper, so neither
    // scraper can pick up the other's events. The inventory page spans both:
    // union eVenue in and count, sum and page over the combined set so the
    // totals agree with what the table shows. Both scrapers write the identical
    // ConsecutiveGroup shape, so nothing else here has to change.
    const matchStage = { $match: query };
    const unionEvenue = {
      $unionWith: { coll: EVENUE_GROUPS_COLLECTION, pipeline: [{ $match: query }] },
    };
    // Telecharge, ATG and tickets.com inventory are their own collections too, unioned the same way.
    const unionTelecharge = {
      $unionWith: { coll: TELECHARGE_GROUPS_COLLECTION, pipeline: [{ $match: query }] },
    };
    const unionAtg = {
      $unionWith: { coll: ATG_GROUPS_COLLECTION, pipeline: [{ $match: query }] },
    };
    const unionTicketscom = {
      $unionWith: { coll: TICKETSCOM_GROUPS_COLLECTION, pipeline: [{ $match: query }] },
    };

    const [countAgg, qtyAgg] = await Promise.all([
      ConsecutiveGroup.aggregate([matchStage, unionEvenue, unionTelecharge, unionAtg, unionTicketscom, { $count: 'n' }]),
      ConsecutiveGroup.aggregate([
        matchStage,
        unionEvenue,
        unionTelecharge,
        unionAtg,
        unionTicketscom,
        { $group: { _id: null, seats: { $sum: '$inventory.quantity' } } },
      ]),
    ]);
    const total = countAgg[0]?.n || 0;
    const totalQuantity = qtyAgg[0]?.seats || 0;

    // Sorted by _id so paging is stable across the union: without an explicit
    // sort the two collections come back in whatever order each scan yields,
    // and a row could repeat or vanish between pages.
    const groups = await ConsecutiveGroup.aggregate([
      matchStage,
      unionEvenue,
      unionTelecharge,
      unionAtg,
      unionTicketscom,
      { $sort: { _id: 1 } },
      { $skip: (page - 1) * limit },
      { $limit: limit },
    ]);

    // Serialize the data to ensure it's a plain object for client components.
    // This converts ObjectIds, Dates, etc., to strings.
    const plainGroups = JSON.parse(JSON.stringify(groups));

    return { groups: plainGroups, total, totalQuantity };
  } catch (error: Error | unknown) {
    console.error('Error fetching paginated consecutive groups:', error);
    return { error: error instanceof Error ? error.message : 'Failed to fetch paginated groups' };
  }
}

/**
 * Deletes all consecutive groups by eventId.
 * @param {string} eventId - The eventId to delete groups for.
 * @returns {Promise<object>} A success message with count of deleted groups or an error object.
 */
export async function deleteConsecutiveGroupsByEventId(eventId: string) {
  await dbConnect();
  try {
    console.log('Attempting to delete consecutive groups for eventId:', eventId);
    
    // First, get the groups to extract inventory IDs for sync deletion
    const groupsToDelete = await ConsecutiveGroup.find({ eventId: eventId }).lean();
    console.log(`Found ${groupsToDelete.length} consecutive groups for eventId: ${eventId}`);
    
    // Extract inventory IDs (use inventory.inventoryId for unique inventory identification)
    const inventoryIdsToDelete = groupsToDelete
      .map(group => group.inventory?.inventoryId?.toString())
      .filter(id => id && id.trim() !== ''); // Filter out empty or null IDs
    
    console.log(`Inventory IDs to delete from sync: ${inventoryIdsToDelete.length} items`);
    if (inventoryIdsToDelete.length > 0) {
      console.log('Sample inventory IDs:', inventoryIdsToDelete.slice(0, 5)); // Show first 5 for debugging
    }
    
    const deleteResult = await ConsecutiveGroup.deleteMany({ eventId: eventId });
    console.log('Delete result:', deleteResult);
    
    // Delete specific inventory items from sync service instead of clearing all
    if (deleteResult.deletedCount > 0 && inventoryIdsToDelete.length > 0) {
      console.log('Deleting specific inventory from sync service...');
      try {
        const syncResult = await deleteInventoryBatchFromSync(inventoryIdsToDelete);
        console.log('Sync deletion result:', syncResult);
        if (!syncResult.success) {
          console.warn('Failed to delete inventory from sync:', syncResult.message);
        }
      } catch (syncError) {
        console.error('Error deleting inventory from sync:', syncError);
        // Don't fail the entire operation if sync deletion fails
      }
    }
    
    return { 
      message: `Successfully deleted ${deleteResult.deletedCount} consecutive seat groups for event and removed ${inventoryIdsToDelete.length} items from sync inventory`, 
      success: true, 
      deletedCount: deleteResult.deletedCount 
    };
  } catch (error: unknown) {
    console.error('Error deleting consecutive groups by eventId:', error);
    return { error: error instanceof Error ? error.message : 'Failed to delete consecutive groups for event', success: false };
  }
}

/**
 * Deletes all consecutive groups for multiple events by their eventIds.
 * @param {string[]} eventIds - Array of eventIds to delete groups for.
 * @returns {Promise<object>} A success message with count of deleted groups or an error object.
 */
export async function deleteConsecutiveGroupsByEventIds(eventIds: string[]) {
  await dbConnect();
  try {
    console.log(`Attempting to delete consecutive groups for ${eventIds.length} events`);
    
    // First, get the groups to extract inventory IDs for sync deletion
    const groupsToDelete = await ConsecutiveGroup.find({ eventId: { $in: eventIds } }).lean();
    console.log(`Found ${groupsToDelete.length} consecutive groups for events: ${eventIds.join(', ')}`);
    
    // Extract inventory IDs — use inventory.inventoryId to match the singular
    // deleteConsecutiveGroupsByEventId and what the Sync API expects. mapping_id
    // is event-level (Vivid production ID), not the per-row inventory ID.
    const inventoryIdsToDelete = groupsToDelete
      .map(group => group.inventory?.inventoryId?.toString())
      .filter((id): id is string => !!id && id.trim() !== '');
    
    console.log(`Inventory IDs to delete from sync: ${inventoryIdsToDelete.length} items`);
    
    const deleteResult = await ConsecutiveGroup.deleteMany({ eventId: { $in: eventIds } });
    console.log('Delete result:', deleteResult);
    
    // Delete specific inventory items from sync service instead of clearing all
    if (deleteResult.deletedCount > 0 && inventoryIdsToDelete.length > 0) {
      console.log('Deleting specific inventory from sync service after bulk deletion...');
      try {
        const syncResult = await deleteInventoryBatchFromSync(inventoryIdsToDelete);
        console.log('Sync deletion result:', syncResult);
        if (!syncResult.success) {
          console.warn('Failed to delete inventory from sync:', syncResult.message);
        }
      } catch (syncError) {
        console.error('Error deleting inventory from sync:', syncError);
        // Don't fail the entire operation if sync deletion fails
      }
    }
    
    return { 
      message: `Successfully deleted ${deleteResult.deletedCount} consecutive seat groups for ${eventIds.length} events and removed ${inventoryIdsToDelete.length} items from sync inventory`, 
      success: true, 
      deletedCount: deleteResult.deletedCount 
    };
  } catch (error: unknown) {
    console.error('Error deleting consecutive groups by eventIds:', error);
    return { error: error instanceof Error ? error.message : 'Failed to delete consecutive groups for events', success: false };
  }
}


export async function deleteStaleInventory() {
  await dbConnect();
  // This function handles two types of stale inventory:
  // 1. Events with Skip_Scraping = true (inactive events)
  // 2. Orphaned inventory where the event no longer exists in the database
  // This is a cleanup operation to remove stale inventory
  // This should be run periodically or manually by an admin
  try {
    console.log('Starting stale inventory cleanup...');
    
    let totalDeletedCount = 0;
    const cleanupResults = [];
    
    // PART 1: Find events with Skip_Scraping = true (inactive events)
    const inactiveEvents = await Event.find({ Skip_Scraping: true }, 'Event_ID');
    console.log(`Found ${inactiveEvents.length} events with Skip_Scraping = true`);
    
    if (inactiveEvents.length > 0) {
      const inactiveEventIds = inactiveEvents.map(event => event.Event_ID);
      console.log('Inactive Event IDs to clean up:', inactiveEventIds.length);

      // Delete all consecutive groups for inactive events
      const inactiveDeleteResult = await deleteConsecutiveGroupsByEventIds(inactiveEventIds);
      const inactiveDeleted = inactiveDeleteResult.deletedCount || 0;
      totalDeletedCount += inactiveDeleted;
      if (inactiveDeleted > 0) {
        cleanupResults.push(`Deleted ${inactiveDeleted} groups for ${inactiveEventIds.length} inactive events`);
      } else {
        console.log(`No inventory found for ${inactiveEventIds.length} inactive events — nothing to clean`);
      }
    }
    
    // PART 2: Find orphaned inventory (events that no longer exist)
    console.log('Checking for orphaned inventory...');
    
    // Get all unique eventIds from consecutive groups
    const distinctEventIds = await ConsecutiveGroup.distinct('eventId');
    console.log(`Found ${distinctEventIds.length} unique eventIds in consecutive groups`);
    
    if (distinctEventIds.length > 0) {
      // Find which of these eventIds don't exist in the Event collection
      // Note: eventId in ConsecutiveGroup corresponds to Event_ID in Event collection
      const existingEventIds = await Event.find({ Event_ID: { $in: distinctEventIds } }, 'Event_ID');
      const existingEventIdStrings = existingEventIds.map(event => event.Event_ID);
      
      // Find orphaned eventIds (exist in consecutive groups but not in events)
      const orphanedEventIds = distinctEventIds.filter(eventId => 
        !existingEventIdStrings.includes(eventId)
      );
      
      console.log(`Found ${orphanedEventIds.length} orphaned eventIds:`, orphanedEventIds);
      
      if (orphanedEventIds.length > 0) {
        // Delete consecutive groups for orphaned events
        const orphanedDeleteResult = await deleteConsecutiveGroupsByEventIds(orphanedEventIds);
        const orphanedDeleted = orphanedDeleteResult.deletedCount || 0;
        totalDeletedCount += orphanedDeleted;
        if (orphanedDeleted > 0) {
          cleanupResults.push(`Deleted ${orphanedDeleted} groups for ${orphanedEventIds.length} orphaned events`);
        } else {
          console.log(`No inventory found for ${orphanedEventIds.length} orphaned events — nothing to clean`);
        }
      }
    }
    
    // SUMMARY
    if (totalDeletedCount === 0) {
      console.log('No stale inventory found');
      return { message: 'No stale inventory found', success: true, deletedCount: 0 };
    }
    
    const summaryMessage = `Successfully cleaned up stale inventory: ${cleanupResults.join(', ')}`;
    console.log('Cleanup completed:', summaryMessage);
    
    return { 
      message: summaryMessage, 
      success: true, 
      deletedCount: totalDeletedCount,
      details: cleanupResults
    };
  } catch (error: unknown) {
    console.error('Error deleting stale inventory:', error);
    return { error: error instanceof Error ? error.message : 'Failed to delete stale inventory', success: false };
  }
}
